import { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { PurgeReport } from "@todo/contract";
import { OpLogEntry } from "@todo/domain/history";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const at = (profile: string, id?: string) =>
  `/profiles/${profile}/tasks${id === undefined ? "" : `/${id}`}`;
const historyRows = Schema.decodeUnknownSync(Schema.Array(OpLogEntry));
const decodePurge = Schema.decodeUnknownSync(PurgeReport, {
  onExcessProperty: "error",
});

async function transferFixture(
  run: (fixture: {
    http: ReturnType<typeof caller>;
    home: string;
    database: string;
  }) => Promise<void>,
) {
  const home = createScratchDirectory("m63-http-");
  const database = join(home.path, "todo.db");
  const server = launchServer(binary, home.path, { TODO_DB: database });
  try {
    const ready = await server.ready;
    expect(ready.engine.version).toBe("3.54.1");
    const http = caller(ready.port);
    const passphrase = randomBytes(24).toString("base64url");
    await provision(`${database}.sock`, {
      kind: "init",
      profile: "source",
      passphrase,
    });
    await provision(`${database}.sock`, {
      kind: "init",
      profile: "destination",
    });
    await http.login(passphrase);
    await run({ http, home: home.path, database });
  } finally {
    try {
      await server.stop();
    } finally {
      home.remove();
    }
  }
}

describe.skipIf(!binary)("packaged transfer and erasure HTTP", () => {
  it("copies both Attachment kinds and atomically moves a Task with both incident edge directions", async () => {
    await transferFixture(async ({ http, home }) => {
      const source = await http.write("POST", at("source"), {
        title: "transfer source",
        project_name: "shared name",
        tag_names: ["daily"],
        external_id: "external-key",
      });
      const prerequisite = await http.write("POST", at("source"), {
        title: "prerequisite",
      });
      const dependent = await http.write("POST", at("source"), {
        title: "dependent",
        depends_on: [source.id],
      });
      const s = at("source", source.id);
      const d = at("destination", source.id);
      const local = join(home, "ordinary.txt");
      writeFileSync(local, "ordinary file");
      await http.write("POST", `${s}/attachments`, {
        from_version: 1,
        location: { kind: "file", path: local },
      });
      const attached = await http.write("POST", `${s}/attachments/upload`, {
        from_version: 2,
        mime_type: "image/png",
        data: png,
      });
      expect(attached.version).toBe(3);
      await http.call("POST", `${s}/dependencies`, 200, {
        payload: { from_version: 3, blocker_id: prerequisite.id },
      });
      const sourceWriter = (
        await http.token("scoped source writer", "source", "read-write")
      ).credential;
      const destinationWriter = (
        await http.token(
          "scoped destination writer",
          "destination",
          "read-write",
        )
      ).credential;
      const transfer = { from_version: 4, destination_profile: "destination" };
      for (const authorization of [sourceWriter, destinationWriter]) {
        for (const verb of ["move", "copy"]) {
          const refused = await http.call("POST", `${s}/${verb}`, 403, {
            payload: transfer,
            authorization,
          });
          expect(refused.body).toMatchObject({
            _tag: "Forbidden",
            message: "profile_scope",
          });
        }
      }
      const copy = await http.write("POST", `${s}/copy`, transfer);
      expect(copy).toMatchObject({
        profile_id: "destination",
        version: 1,
        external_id: null,
        occurrence: null,
        legacy_series_detached: true,
        created_at: source.created_at,
      });
      expect(copy.id).not.toBe(source.id);
      expect(copy.project_id).not.toBe(source.project_id);
      const [file, image] = copy.attachments ?? [];
      const [sourceFile, sourceImage] = attached.attachments ?? [];
      if (
        file?.kind !== "file" ||
        image?.kind !== "image" ||
        sourceFile?.kind !== "file" ||
        sourceImage?.kind !== "image"
      )
        throw new Error(
          "Expected one ordinary and one managed Attachment per Task",
        );
      expect(file.path).toBe(local);
      expect(file.id).not.toBe(sourceFile.id);
      expect(image.id).not.toBe(sourceImage.id);
      expect(image.path).not.toBe(sourceImage.path);
      expect(readFileSync(image.path).toString("base64")).toBe(png);
      expect(readFileSync(sourceImage.path).toString("base64")).toBe(png);
      const copied = historyRows(
        (await http.call("GET", `${at("destination", copy.id)}/history`, 200))
          .body,
      );
      expect(copied).toMatchObject([
        {
          event: {
            kind: "TaskCreated",
            task: { row_version: 1 },
            copied_from: {
              profile_id: "source",
              profile_name: "source",
              source_task_id: source.id,
            },
          },
        },
      ]);
      expect(copy.operation_position?.seq).toBe(copied[0]?.seq);

      const moved = await http.write("POST", `${s}/move`, transfer);
      expect(moved).toMatchObject({
        id: source.id,
        external_id: "external-key",
        version: 5,
        profile_id: "destination",
        attachments: attached.attachments,
      });
      expect(moved.removed_dependencies).toEqual(
        [
          {
            profile_id: "source",
            dependent_id: source.id,
            blocker_id: prerequisite.id,
          },
          {
            profile_id: "source",
            dependent_id: dependent.id,
            blocker_id: source.id,
          },
        ].sort((left, right) =>
          left.dependent_id.localeCompare(right.dependent_id),
        ),
      );
      expect(moved.affected_versions).toEqual([
        {
          id: dependent.id,
          from_version: 1,
          to_version: 2,
          updated_at: moved.updated_at,
        },
      ]);
      await http.call("GET", s, 404);
      const sourceHistory = historyRows(
        (
          await http.call("GET", `${s}/history`, 200, {
            authorization: sourceWriter,
          })
        ).body,
      );
      const destinationHistory = historyRows(
        (
          await http.call("GET", `${d}/history`, 200, {
            authorization: destinationWriter,
          })
        ).body,
      );
      const departure = sourceHistory.at(-1);
      const arrival = destinationHistory.at(-1);
      if (
        departure?.event.kind !== "TaskMovedOut" ||
        arrival?.event.kind !== "TaskMovedIn"
      )
        throw new Error("The Move requires both History halves");
      expect(arrival.event.move_id).toBe(departure.event.move_id);
      expect(arrival.actor).toBe(departure.actor);
      expect(arrival.event.occurred_at).toBe(departure.event.occurred_at);
      expect(arrival.seq).toBe(departure.seq + 1);
      expect(moved.operation_position).toEqual({
        generation: "initial",
        seq: arrival.seq,
      });
      const opposite = await http.write("POST", `${s}/revert`, {
        from_version: 5,
        seq: departure.seq,
      });
      expect(opposite).toMatchObject({
        id: source.id,
        profile_id: "source",
        version: 6,
        external_id: "external-key",
      });
      await http.call("GET", d, 404);
      const again = historyRows(
        (await http.call("GET", `${s}/history`, 200)).body,
      ).at(-1);
      expect(again).toMatchObject({
        event: {
          kind: "TaskMovedIn",
          original_seq: departure.seq,
          task: { row_version: 6 },
        },
      });
      expect(opposite.operation_position?.seq).toBe(again?.seq);
    });
  }, 20_000);

  it("previews without effects, erases committed and rejected History and Snapshots, and keeps related content", async () => {
    await transferFixture(async ({ http, home, database }) => {
      const erased = await http.write("POST", at("source"), {
        title: "M63_PRIVATE_PURGE_TITLE",
        tag_names: ["shared", "m63-private-tag"],
        project_name: "shared project",
      });
      const related = await http.write("POST", at("source"), {
        title: "M63_RETAINED_NEIGHBOR",
        depends_on: [erased.id],
        tag_names: ["shared"],
        project_name: "shared project",
      });
      const source = at("source", erased.id);
      const reader = (
        await http.token("purge read-only", "source", "read-only")
      ).credential;
      const writer = await http.token("purge writer", "source", "read-write");
      const foreign = (
        await http.token("purge foreign", "destination", "read-write")
      ).credential;
      const image = await http.write("POST", `${source}/attachments/upload`, {
        from_version: 1,
        mime_type: "image/png",
        data: png,
      });
      const [attachment] = image.attachments ?? [];
      if (attachment?.kind !== "image")
        throw new Error("Expected managed image");
      const ordinary = join(home, "ordinary.txt");
      writeFileSync(ordinary, "retained ordinary contents");
      await http.write("POST", `${source}/attachments`, {
        from_version: 2,
        location: { kind: "file", path: ordinary },
      });
      await http.call("PATCH", source, 409, {
        payload: {
          from_version: 1,
          changes: { title: "M63_PRIVATE_REJECTED" },
        },
      });
      const purge = async (
        version: number,
        status: number,
        options: { dry_run?: true; authorization?: string | null } = {},
      ) => {
        const { dry_run, authorization } = options;
        return (
          await http.call("POST", `${source}/purge`, status, {
            ...(authorization === undefined ? {} : { authorization }),
            payload: { from_version: version, ...(dry_run ? { dry_run } : {}) },
          })
        ).body;
      };
      expect(await purge(1, 403, { authorization: reader })).toMatchObject({
        _tag: "Forbidden",
        message: "write_scope",
      });
      expect(await purge(1, 403, { authorization: foreign })).toMatchObject({
        _tag: "Forbidden",
        message: "profile_scope",
      });
      expect(await purge(1, 409)).toMatchObject({
        _tag: "Conflict",
        latest: { version: 3, deleted_at: null },
      });
      expect(await purge(3, 422)).toMatchObject({
        _tag: "InvalidTask",
        message: "validation",
        latest: { version: 3, deleted_at: null },
      });
      const tombstone = await http.write(
        "DELETE",
        `${source}?from_version=3&with_dependencies=true`,
      );
      expect(tombstone.version).toBe(4);
      const history = async () =>
        historyRows(
          (
            await http.call("GET", `${source}/history`, 200, {
              authorization: reader,
            })
          ).body,
        );
      await http.call("GET", source, 404, { authorization: reader });
      expect(await purge(3, 409)).toMatchObject({
        _tag: "Conflict",
        latest: { version: 4, deleted_at: tombstone.deleted_at },
      });
      const before = await history();
      const snapshots = join(home, "snapshots");
      // Only the daily Snapshot, taken at init, is there before the Purge.
      const initial = readdirSync(snapshots).sort();
      expect(initial).toHaveLength(2);
      const preview = decodePurge(
        await purge(4, 200, {
          dry_run: true,
          authorization: writer.credential,
        }),
      );
      expect(preview).toEqual({
        generated_at: expect.any(String),
        status: "would_purge",
        dry_run: true,
      });
      expect(await history()).toEqual(before);
      expect(readdirSync(snapshots).sort()).toEqual(initial);
      expect(readFileSync(attachment.path).toString("base64")).toBe(png);

      const reply = decodePurge(
        await purge(4, 200, { authorization: writer.credential }),
      );
      const result = await history();
      const stable = (rows: typeof before) =>
        rows.map(
          ({
            seq,
            actor,
            profile,
            outcome,
            from_version,
            to_version,
            event,
            reason,
          }) => ({
            seq,
            actor,
            profile,
            outcome,
            from_version,
            to_version,
            occurred: event.occurred_at,
            reason,
          }),
        );
      expect(stable(result.slice(0, -1))).toEqual(stable(before));
      expect(result.at(-1)).toMatchObject({
        actor: writer.id,
        outcome: "committed",
        from_version: 4,
        to_version: null,
        event: {
          kind: "TaskHistoryRedacted",
          original_kind: "TaskPurged",
          task_ids: [erased.id],
          replay: { versions: [{ id: erased.id, version: 4 }] },
        },
      });
      expect(reply).toEqual({
        generated_at: expect.any(String),
        status: "deleted",
        operation_position: { generation: "initial", seq: result.at(-1)?.seq },
      });
      expect(JSON.stringify(result)).not.toContain("M63_PRIVATE");
      expect(JSON.stringify(result)).not.toContain("m63-private-tag");
      expect(existsSync(attachment.path)).toBe(false);
      expect(readFileSync(ordinary, "utf8")).toBe("retained ordinary contents");
      expect(
        (await http.call("GET", at("source", related.id), 200)).body,
      ).toMatchObject({ title: "M63_RETAINED_NEIGHBOR", version: 2 });
      const files = readdirSync(snapshots).sort();
      // Four Snapshot files: the daily pair and the pre-purge pair. The Purge
      // also writes the Purged-id journal (P1 7fd79a4f), which candidate 15 does not.
      expect(files.filter((name) => name !== "purged.json")).toHaveLength(4);
      expect(
        JSON.parse(readFileSync(join(snapshots, "purged.json"), "utf8")),
      ).toEqual([erased.id]);
      const copy = files.find(
        (name) => name.endsWith(".sqlite") && !initial.includes(name),
      );
      if (!copy) throw new Error("Missing pre-purge SQLite copy");
      expect(readFileSync(join(snapshots, copy)).includes("M63_PRIVATE")).toBe(
        false,
      );
      expect(
        readFileSync(join(snapshots, copy)).includes("M63_RETAINED_NEIGHBOR"),
      ).toBe(true);
      expect(readFileSync(database).includes("M63_PRIVATE")).toBe(false);
      const deleted = before.find(({ event }) => event.kind === "TaskDeleted");
      expect(
        (
          await http.call("POST", `${source}/revert`, 422, {
            payload: { from_version: 4, seq: deleted?.seq },
          })
        ).body,
      ).toMatchObject({ _tag: "InvalidTask", message: "task_purged" });
      await http.call("POST", `${source}/transition`, 404, {
        payload: { action: "reopen", from_version: 4 },
      });
      await purge(4, 404);
    });
  }, 20_000);

  it("a real concurrent SQLite Writer that holds BEGIN IMMEDIATE blocks DELETE without mutating the Task", async () => {
    await transferFixture(async ({ http, database }) => {
      const task = await http.write("POST", at("source"), {
        title: "task behind held writer",
      });
      const path = at("source", task.id);
      const held = new Database(database, { readwrite: true, strict: true });
      try {
        held.exec("BEGIN IMMEDIATE");
        await http.call("DELETE", `${path}?from_version=1`, 500);
      } finally {
        if (held.inTransaction) held.exec("ROLLBACK");
        held.close();
      }
      expect((await http.call("GET", path, 200)).body).toMatchObject({
        version: 1,
        deleted_at: null,
      });
      expect(
        historyRows((await http.call("GET", `${path}/history`, 200)).body),
      ).toMatchObject([
        { outcome: "committed", event: { kind: "TaskCreated" } },
      ]);
    });
  });

  it("rejects an interrupted Move at arrival and leaves neither half committed", async () => {
    await transferFixture(async ({ http, database }) => {
      const task = await http.write("POST", at("source"), {
        title: "rollback mover",
      });
      const dependent = await http.write("POST", at("source"), {
        title: "rollback dependent",
        depends_on: [task.id],
      });
      const source = at("source", task.id);
      const dest = at("destination", task.id);
      const pre = (await http.call("GET", `${source}/history`, 200)).body;
      const control = new Database(database, { readwrite: true, strict: true });
      try {
        control.exec(`CREATE TRIGGER m63_arrival_abort BEFORE INSERT ON op_log
          WHEN json_extract(NEW.event, '$.kind') = 'TaskMovedIn'
          BEGIN SELECT RAISE(ABORT, 'm63 arrival failure'); END`);
        await http.call("POST", `${source}/move`, 500, {
          payload: { from_version: 1, destination_profile: "destination" },
        });
      } finally {
        control.exec("DROP TRIGGER IF EXISTS m63_arrival_abort");
        control.close();
      }
      expect((await http.call("GET", `${source}/history`, 200)).body).toEqual(
        pre,
      );
      expect((await http.call("GET", `${dest}/history`, 200)).body).toEqual([]);
      expect(
        (await http.call("GET", at("source", dependent.id), 200)).body,
      ).toMatchObject({ version: 1, depends_on: [task.id] });
      await http.call("GET", dest, 404);
      expect(
        (
          await http.write("POST", `${source}/move`, {
            from_version: 1,
            destination_profile: "destination",
          })
        ).version,
      ).toBe(2);
    });
  });

  it("checks existing Snapshot checksums before live redaction and refreshes the manifests at their original cuts", async () => {
    await transferFixture(async ({ http, home, database }) => {
      const root = join(home, "snapshots");
      const daily = readdirSync(root).filter((name) => name.endsWith(".json"));
      expect(daily).toHaveLength(1);
      const task = await http.write("POST", at("source"), {
        title: "M63_PRIVATE_EXISTING_SNAPSHOT",
      });
      const path = at("source", task.id);
      await http.call("POST", "/profiles/source/import", 200, {
        payload: {
          items: [{ external_id: "m63-existing", title: "Existing fixture" }],
        },
      });
      const oldManifest = readdirSync(root).find(
        (name) => name.endsWith(".json") && !daily.includes(name),
      );
      if (!oldManifest)
        throw new Error("Import failed to create the pre-existing Snapshot");
      const oldDatabase = join(
        root,
        oldManifest.replace(/\.json$/u, ".sqlite"),
      );
      const manifestPath = join(root, oldManifest);
      const beforeManifest = readFileSync(manifestPath, "utf8");
      expect(
        readFileSync(oldDatabase).includes("M63_PRIVATE_EXISTING_SNAPSHOT"),
      ).toBe(true);
      await http.call("POST", "/profiles/source/import", 200, {
        payload: {
          items: [{ external_id: "m63-newer", title: "Newer fixture" }],
        },
      });
      const newerName = readdirSync(root).find(
        (name) =>
          name.endsWith(".json") &&
          name !== oldManifest &&
          !daily.includes(name),
      );
      if (!newerName) throw new Error("Missing newer Snapshot");
      const newerDatabase = join(
        root,
        newerName.replace(/\.json$/u, ".sqlite"),
      );
      expect(
        readFileSync(newerDatabase).includes("M63_PRIVATE_EXISTING_SNAPSHOT"),
      ).toBe(true);
      const deleted = await http.write("DELETE", `${path}?from_version=1`);
      const beforeHistory = (await http.call("GET", `${path}/history`, 200))
        .body;
      expect(readFileSync(`${database}-wal`).length).toBeGreaterThan(0);
      writeFileSync(
        manifestPath,
        beforeManifest.replace(
          /"sha256": "[a-f0-9]{64}"/u,
          `"sha256": "${"0".repeat(64)}"`,
        ),
      );
      const purge = () => ({ payload: { from_version: deleted.version } });
      const corrupt = oldManifest.replace(/\.json$/u, "");
      expect(
        (await http.call("POST", `${path}/purge`, 422, purge())).body,
      ).toEqual({
        _tag: "InvalidTask",
        exit_code: 2,
        exit_meaning: "validation or usage",
        message: `Snapshot ${corrupt} checksum mismatch; Purge stopped`,
        code: "invalid_snapshot",
        details: { snapshot_id: corrupt },
      });
      expect((await http.call("GET", `${path}/history`, 200)).body).toEqual(
        beforeHistory,
      );
      expect(readdirSync(root)).toHaveLength(6);
      expect(
        readFileSync(newerDatabase).includes("M63_PRIVATE_EXISTING_SNAPSHOT"),
      ).toBe(false);
      expect(
        readFileSync(oldDatabase).includes("M63_PRIVATE_EXISTING_SNAPSHOT"),
      ).toBe(true);
      writeFileSync(manifestPath, beforeManifest);
      await http.call("POST", `${path}/purge`, 200, purge());
      const after = JSON.parse(readFileSync(manifestPath, "utf8"));
      const before = JSON.parse(beforeManifest);
      expect(after).toMatchObject({
        id: before.id,
        created_at: before.created_at,
        reason: before.reason,
        seq: before.seq,
      });
      expect(after.sha256).not.toBe(before.sha256);
      expect(after.sha256).toBe(
        createHash("sha256").update(readFileSync(oldDatabase)).digest("hex"),
      );
      for (const file of readdirSync(root).filter((name) =>
        name.endsWith(".sqlite"),
      )) {
        expect(
          readFileSync(join(root, file)).includes(
            "M63_PRIVATE_EXISTING_SNAPSHOT",
          ),
        ).toBe(false);
      }
      const newName = readdirSync(root).find(
        (name) =>
          name.endsWith(".json") &&
          name !== "purged.json" &&
          name !== oldManifest &&
          name !== newerName &&
          !daily.includes(name),
      );
      if (!newName) throw new Error("Missing redacted pre-purge Snapshot");
      const newManifest = JSON.parse(readFileSync(join(root, newName), "utf8"));
      expect(newManifest).toMatchObject({
        reason: "pre-purge",
        seq: deleted.operation_position?.seq,
      });
    });
  });
});

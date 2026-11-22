import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { at, png, transferFixture } from "./fixtures/transfer-http.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
/** The bytes of `png` once decoded. */
const imageBytes = 68;
const payloadFor = (version: number, destination = "destination") => ({
  from_version: version,
  destination_profile: destination,
});

/**
 * Everything the server keeps about Tasks and History, as one digest, and how
 * many rows History holds. Sign-ins and Tokens are left out: a request may
 * touch their bookkeeping, and a preview must not touch anything else.
 */
function stored(database: string) {
  const db = new Database(database, { readonly: true, strict: true });
  try {
    const tables = db
      .query<{ name: string }, []>(
        `SELECT name FROM sqlite_master
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
           AND sql NOT LIKE 'CREATE VIRTUAL TABLE%'
           AND name NOT IN ('credentials', 'owner')
         ORDER BY name`,
      )
      .all();
    const digest = createHash("sha256");
    for (const { name } of tables)
      digest.update(
        `${name}\n${JSON.stringify(
          db.query(`SELECT * FROM "${name}"`).all(),
          (_key, value) =>
            typeof value === "bigint" ? value.toString() : value,
        )}\n`,
      );
    const log = db
      .query<{ rows: number }, []>("SELECT count(*) AS rows FROM op_log")
      .get();
    return {
      tables: tables.length,
      rows: log?.rows,
      digest: digest.digest("hex"),
    };
  } finally {
    db.close();
  }
}

/** The managed files under an Attachment root, with their sizes. */
function files(root: string) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
    .map((path) => [path, statSync(path).size] as const);
}

const withoutTime = ({ updated_at: _time, ...rest }: Record<string, unknown>) =>
  rest;

describe.skipIf(!binary)("packaged Move and Copy preview", () => {
  it("previews a Move with the real result and writes nothing", async () => {
    await transferFixture(binary, async ({ http, database }) => {
      const blocker = await http.write("POST", at("source"), {
        title: "blocker",
      });
      const task = await http.write("POST", at("source"), {
        title: "moving",
        project_name: "shared",
        tag_names: ["daily"],
        depends_on: [blocker.id],
      });
      const path = at("source", task.id);
      const before = stored(database);
      expect(before.tables).toBeGreaterThan(5);

      const preview = await http.call("POST", `${path}/move`, 200, {
        payload: { ...payloadFor(1), dry_run: true },
      });
      expect(preview.body).toMatchObject({
        id: task.id,
        profile_id: "destination",
        version: 2,
        title: "moving",
        dry_run: true,
        removed_dependencies: [
          {
            profile_id: "source",
            dependent_id: task.id,
            blocker_id: blocker.id,
          },
        ],
      });
      // Nothing was committed, so there is no position to compare, and a Move has no images.
      expect(preview.body).not.toHaveProperty("operation_position");
      expect(preview.body).not.toHaveProperty("managed_image_count");
      expect(stored(database)).toEqual(before);
      expect((await http.call("GET", path, 200)).body).toMatchObject({
        profile_id: "source",
        version: 1,
      });
      await http.call("GET", at("destination", task.id), 404);
      expect((await http.call("GET", at("destination"), 200)).body).toEqual([]);

      // Asking again is the same answer: the first preview left no trace to change it. The
      // destination has no Project or Tag of these names, so each preview mints its own ids for
      // them (as the real Move does) and neither is kept: those two fields are the only difference.
      const again = await http.call("POST", `${path}/move`, 200, {
        payload: { ...payloadFor(1), dry_run: true },
      });
      const answer = (body: unknown) => body as Record<string, unknown>;
      const {
        project_id: _a,
        tags: _b,
        ...first
      } = withoutTime(answer(preview.body));
      const {
        project_id: _c,
        tags: _d,
        ...repeated
      } = withoutTime(answer(again.body));
      expect(Object.keys(repeated)).toEqual(Object.keys(first));
      for (const [field, value] of Object.entries(first))
        expect(repeated[field], field).toEqual(value);
      for (const body of [preview.body, again.body])
        expect(body, "minted ids").toMatchObject({
          project_id: expect.any(String),
          tags: [expect.any(String)],
        });
      expect(stored(database)).toEqual(before);

      // The real Move, which dry_run false names, is the result the preview promised.
      const real = await http.call("POST", `${path}/move`, 200, {
        payload: { ...payloadFor(1), dry_run: false },
      });
      expect(real.body).toMatchObject({
        id: task.id,
        profile_id: "destination",
        version: 2,
        operation_position: { seq: expect.any(Number) },
      });
      expect(real.body).not.toHaveProperty("dry_run");
      const promised = preview.body as Record<string, unknown>;
      const done = real.body as Record<string, unknown>;
      for (const field of [
        "removed_dependencies",
        "affected_versions",
        "version",
        "title",
      ])
        expect(done[field], field).toEqual(promised[field]);
      // A Move is two rows of History: the Task leaving one Profile and arriving in the other.
      expect(stored(database).rows).toBe((before.rows ?? 0) + 2);
    });
  }, 30_000);

  it("previews a Copy with the managed image count and bytes the real Copy writes", async () => {
    await transferFixture(binary, async ({ http, home, database }) => {
      const task = await http.write("POST", at("source"), {
        title: "copy source",
        external_id: "copy-key",
      });
      const path = at("source", task.id);
      const local = join(home, "ordinary.txt");
      writeFileSync(local, "ordinary file");
      await http.write("POST", `${path}/attachments`, {
        from_version: 1,
        location: { kind: "file", path: local },
      });
      const first = await http.write("POST", `${path}/attachments/upload`, {
        from_version: 2,
        mime_type: "image/png",
        data: png,
      });
      await http.write("POST", `${path}/attachments/upload`, {
        from_version: 3,
        mime_type: "image/png",
        data: png,
      });
      const image = (first.attachments ?? []).find(
        (attachment) => attachment.kind === "image",
      );
      if (image?.kind !== "image") throw new Error("Expected a managed image");
      // <root>/<Profile key>/<Task key>/<file>
      const root = dirname(dirname(dirname(image.path)));
      const before = stored(database);
      const filesBefore = files(root);
      expect(filesBefore).toHaveLength(2);

      const preview = await http.call("POST", `${path}/copy`, 200, {
        payload: { ...payloadFor(4), dry_run: true },
      });
      expect(preview.body).toMatchObject({
        profile_id: "destination",
        version: 1,
        external_id: null,
        dry_run: true,
        managed_image_count: 2,
        managed_image_bytes: 2 * imageBytes,
      });
      const projected = preview.body as { id: string; attachments: unknown[] };
      expect(projected.attachments).toHaveLength(3);
      // The projected Task is never written: its id is not the source's and finds nothing.
      expect(projected.id).not.toBe(task.id);
      await http.call("GET", at("destination", projected.id), 404);
      expect((await http.call("GET", at("destination"), 200)).body).toEqual([]);
      expect(files(root)).toEqual(filesBefore);
      expect(stored(database)).toEqual(before);

      const real = await http.write("POST", `${path}/copy`, payloadFor(4));
      const written = files(root).filter(
        ([file]) => !filesBefore.some(([known]) => known === file),
      );
      expect(written).toHaveLength(2);
      const copied = (real.attachments ?? []).filter(
        (attachment) => attachment.kind === "image",
      );
      expect(copied).toHaveLength(2);
      expect(written.reduce((total, [, size]) => total + size, 0)).toBe(
        2 * imageBytes,
      );
      for (const attachment of copied)
        if (attachment.kind === "image")
          expect(readFileSync(attachment.path).toString("base64")).toBe(png);
      expect(real.id).not.toBe(projected.id);
    });
  }, 30_000);

  it("previews a Copy with no managed images as zero, not absence", async () => {
    await transferFixture(binary, async ({ http }) => {
      const task = await http.write("POST", at("source"), { title: "plain" });
      const preview = await http.call(
        "POST",
        `${at("source", task.id)}/copy`,
        200,
        { payload: { ...payloadFor(1), dry_run: true } },
      );
      expect(preview.body).toMatchObject({
        dry_run: true,
        managed_image_count: 0,
        managed_image_bytes: 0,
      });
    });
  }, 30_000);

  it("refuses a preview exactly as it refuses the real call, and only the real call records it", async () => {
    await transferFixture(binary, async ({ http, database }) => {
      const stale = await http.write("POST", at("source"), { title: "stale" });
      await http.write("PATCH", at("source", stale.id), {
        from_version: 1,
        changes: { title: "stale, edited" },
      });
      const clash = await http.write("POST", at("source"), {
        title: "clashing",
        external_id: "shared-key",
      });
      await http.write("POST", at("destination"), {
        title: "holds the key",
        external_id: "shared-key",
      });
      const plain = await http.write("POST", at("source"), { title: "plain" });
      const ghost = "00000000-0000-4000-8000-000000000000";
      const cases: [
        label: string,
        verb: "move" | "copy",
        task: string,
        payload: { from_version: number; destination_profile: string },
        status: number,
        body: object,
      ][] = [
        [
          "stale Version, Move",
          "move",
          stale.id,
          payloadFor(1),
          409,
          { _tag: "Conflict", latest: { id: stale.id, version: 2 } },
        ],
        [
          "stale Version, Copy",
          "copy",
          stale.id,
          payloadFor(1),
          409,
          { _tag: "Conflict", latest: { id: stale.id, version: 2 } },
        ],
        [
          "external id taken in the destination",
          "move",
          clash.id,
          payloadFor(1),
          422,
          {
            _tag: "InvalidTask",
            message:
              '"Destination" already has a Task with external id "shared-key". Choose another Profile.',
            details: { external_id: "shared-key", profile_id: "destination" },
          },
        ],
        [
          "Copy into the same Profile",
          "copy",
          plain.id,
          payloadFor(1, "source"),
          422,
          { _tag: "InvalidTask", message: "Copy needs a different Profile." },
        ],
        [
          "Move into the same Profile",
          "move",
          plain.id,
          payloadFor(1, "source"),
          422,
          { _tag: "InvalidTask", message: "validation" },
        ],
        [
          "a destination that is not there",
          "move",
          plain.id,
          payloadFor(1, "nowhere"),
          422,
          { _tag: "InvalidTask", message: "validation" },
        ],
        [
          "a Task that is not there",
          "copy",
          ghost,
          payloadFor(1),
          404,
          { _tag: "NotFound" },
        ],
      ];
      for (const [label, verb, task, payload, status, body] of cases) {
        const path = `${at("source", task)}/${verb}`;
        const before = stored(database);
        const preview = await http.call("POST", path, status, {
          payload: { ...payload, dry_run: true },
        });
        expect(preview.body, label).toMatchObject(body);
        // The rules refused it inside the preview, which the fork threw away.
        expect(stored(database), label).toEqual(before);
        const real = await http.call("POST", path, status, { payload });
        expect(real.body, label).toEqual(preview.body);
        // The real call keeps its record of the refusal; the preview did not.
        expect(stored(database).rows, label).toBe((before.rows ?? 0) + 1);
      }
    });
  }, 60_000);

  it("refuses a caller who may not write like the real call does, and audits it the same way", async () => {
    await transferFixture(binary, async ({ http, database }) => {
      const task = await http.write("POST", at("source"), { title: "guarded" });
      const reader = (await http.token("preview reader", "source", "read-only"))
        .credential;
      const foreign = (
        await http.token("preview foreign", "destination", "read-write")
      ).credential;
      const audits = () => {
        const db = new Database(database, { readonly: true, strict: true });
        try {
          return db
            .query<{ action: string; detail: string }, []>(
              `SELECT json_extract(event, '$.action') AS action,
                      json_extract(event, '$.detail') AS detail
               FROM op_log WHERE json_extract(event, '$.kind') = 'AuthAttemptRejected'
               ORDER BY seq`,
            )
            .all();
        } finally {
          db.close();
        }
      };
      expect(audits()).toEqual([]);
      for (const verb of ["move", "copy"]) {
        const path = `${at("source", task.id)}/${verb}`;
        const payload = payloadFor(1);
        const preview = await http.call("POST", path, 403, {
          payload: { ...payload, dry_run: true },
          authorization: reader,
        });
        expect(preview.body).toMatchObject({
          _tag: "Forbidden",
          message: "write_scope",
        });
        // The refusal of who may write happens in the live Store, before any preview, so it is
        // recorded as every refused sign-in is: once a minute for the same caller and reason.
        if (verb === "move")
          expect(audits()).toEqual([
            { action: "authenticate", detail: "write_scope" },
          ]);
        const real = await http.call("POST", path, 403, {
          payload,
          authorization: reader,
        });
        expect(real.body).toEqual(preview.body);
      }
      // A real Move or Copy authenticates its source and destination as `authenticate` too, as
      // candidate 15 does, so the real call repeats the preview's row and adds no other action.
      expect(new Set(audits().map(({ action }) => action))).toEqual(
        new Set(["authenticate"]),
      );
      expect(new Set(audits().map(({ detail }) => detail))).toEqual(
        new Set(["write_scope"]),
      );
      const foreignPreview = await http.call(
        "POST",
        `${at("source", task.id)}/move`,
        403,
        {
          payload: { ...payloadFor(1), dry_run: true },
          authorization: foreign,
        },
      );
      expect(foreignPreview.body).toMatchObject({
        _tag: "Forbidden",
        message: "profile_scope",
      });
      const noCredential = await http.call(
        "POST",
        `${at("source", task.id)}/move`,
        401,
        {
          payload: { ...payloadFor(1), dry_run: true },
          authorization: null,
        },
      );
      expect(noCredential.body).toMatchObject({ _tag: "Unauthorized" });
      // Nothing about the Task changed.
      expect(
        (await http.call("GET", at("source", task.id), 200)).body,
      ).toMatchObject({
        profile_id: "source",
        version: 1,
      });
    });
  }, 30_000);

  it("audits a refused preview under the Profile it refused, as authenticate, with the real call's detail", async () => {
    await transferFixture(binary, async ({ http, database }) => {
      const task = await http.write("POST", at("source"), { title: "guarded" });
      const writer = (
        await http.token("preview writer", "source", "read-write")
      ).credential;
      const foreign = (
        await http.token("preview foreign", "destination", "read-write")
      ).credential;
      type Row = { action: string; detail: string; profile: string | null };
      const audits = () => {
        const db = new Database(database, { readonly: true, strict: true });
        try {
          return db
            .query<Row, []>(
              `SELECT json_extract(event, '$.action') AS action,
                      json_extract(event, '$.detail') AS detail,
                      profile
               FROM op_log WHERE json_extract(event, '$.kind') = 'AuthAttemptRejected'
               ORDER BY seq`,
            )
            .all();
        } finally {
          db.close();
        }
      };
      // A refusal is recorded once a minute for the same caller, Profile and reason, so the real
      // call that follows a preview repeats its row. The rows are compared without that repeat.
      const distinct = (rows: Row[]) =>
        rows.filter(
          (row, index) =>
            rows.findIndex(
              (other) => JSON.stringify(other) === JSON.stringify(row),
            ) === index,
        );
      const refused = async (
        verb: "move" | "copy",
        authorization: string,
        destination: string,
        rowsAdded: number | undefined,
      ) => {
        const path = `${at("source", task.id)}/${verb}`;
        const payload = payloadFor(1, destination);
        const before = audits().length;
        const preview = await http.call("POST", path, 403, {
          payload: { ...payload, dry_run: true },
          authorization,
        });
        expect(preview.body).toMatchObject({
          _tag: "Forbidden",
          message: "profile_scope",
        });
        // The preview alone, before any real call, leaves exactly this many rows. A repeat of an
        // earlier row is not counted: it is a row only when a minute has turned in between.
        if (rowsAdded !== undefined)
          expect(audits().length - before).toBe(rowsAdded);
        const real = await http.call("POST", path, 403, {
          payload,
          authorization,
        });
        expect(real.body).toEqual(preview.body);
      };
      const authenticate = (profile: string | null): Row => ({
        action: "authenticate",
        detail: "profile_scope",
        profile,
      });
      expect(audits()).toEqual([]);

      // The source is hidden from a Token scoped to the destination: one row, under the source.
      await refused("move", foreign, "destination", 1);
      expect(distinct(audits())).toEqual([authenticate("source")]);

      // The destination is hidden from a Token scoped to the source: one row, under the destination.
      await refused("move", writer, "destination", 1);
      expect(distinct(audits())).toEqual([
        authenticate("source"),
        authenticate("destination"),
      ]);
      // A Copy is refused the same way and is the same row again, not a second kind of row.
      await refused("copy", writer, "destination", undefined);
      expect(distinct(audits())).toEqual([
        authenticate("source"),
        authenticate("destination"),
      ]);

      // A scoped Token cannot tell a hidden destination from an absent one: the same
      // refusal and the same reason, with no Profile to record it under.
      await refused("move", writer, "nowhere", 1);
      expect(distinct(audits())).toEqual([
        authenticate("source"),
        authenticate("destination"),
        authenticate(null),
      ]);
    });
  }, 30_000);
});

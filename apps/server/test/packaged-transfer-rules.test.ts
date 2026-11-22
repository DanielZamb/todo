import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  at,
  historyRows,
  png,
  transferFixture,
} from "./fixtures/transfer-http.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";

function filesUnder(root: string) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

describe.skipIf(!binary)("packaged transfer, Revert and Purge rules", () => {
  it("refuses a stale Version for Move and Copy with a Conflict and no effects", async () => {
    await transferFixture(binary, async ({ http }) => {
      const task = await http.write("POST", at("source"), {
        title: "stale transfer",
      });
      const path = at("source", task.id);
      const edited = await http.write("PATCH", path, {
        from_version: 1,
        changes: { title: "edited once" },
      });
      expect(edited.version).toBe(2);
      for (const verb of ["move", "copy"]) {
        const refused = await http.call("POST", `${path}/${verb}`, 409, {
          payload: { from_version: 1, destination_profile: "destination" },
        });
        expect(refused.body).toMatchObject({
          _tag: "Conflict",
          latest: {
            id: task.id,
            profile_id: "source",
            version: 2,
            title: "edited once",
          },
        });
      }
      expect((await http.call("GET", path, 200)).body).toMatchObject({
        profile_id: "source",
        version: 2,
      });
      await http.call("GET", at("destination", task.id), 404);
      expect((await http.call("GET", at("destination"), 200)).body).toEqual([]);
      const rejected = historyRows(
        (await http.call("GET", `${path}/history`, 200)).body,
      ).filter(({ outcome }) => outcome === "rejected");
      expect(rejected.map(({ reason }) => reason)).toEqual([
        "conflict",
        "conflict",
      ]);
    });
  }, 20_000);

  it("removes the managed files a failed Copy wrote", async () => {
    await transferFixture(binary, async ({ http, database }) => {
      const task = await http.write("POST", at("source"), {
        title: "copy with an image",
      });
      const path = at("source", task.id);
      const uploaded = await http.write("POST", `${path}/attachments/upload`, {
        from_version: 1,
        mime_type: "image/png",
        data: png,
      });
      const [image] = uploaded.attachments ?? [];
      if (image?.kind !== "image") throw new Error("Expected a managed image");
      // <root>/<Profile key>/<Task key>/<file>
      const root = dirname(dirname(dirname(image.path)));
      const before = filesUnder(root);
      expect(before).toEqual([image.path]);

      const control = new Database(database, { readwrite: true, strict: true });
      try {
        control.exec(`CREATE TRIGGER m63_copy_abort BEFORE INSERT ON op_log
          WHEN json_extract(NEW.event, '$.kind') = 'TaskCreated'
            AND json_extract(NEW.event, '$.copied_from') IS NOT NULL
          BEGIN SELECT RAISE(ABORT, 'm63 copy failure'); END`);
        await http.call("POST", `${path}/copy`, 500, {
          payload: { from_version: 2, destination_profile: "destination" },
        });
      } finally {
        control.exec("DROP TRIGGER IF EXISTS m63_copy_abort");
        control.close();
      }
      expect(filesUnder(root)).toEqual(before);
      expect((await http.call("GET", at("destination"), 200)).body).toEqual([]);

      const copy = await http.write("POST", `${path}/copy`, {
        from_version: 2,
        destination_profile: "destination",
      });
      expect(copy.attachments).toHaveLength(1);
      expect(filesUnder(root)).toHaveLength(2);
    });
  }, 20_000);

  it("refuses to Revert an event whose recorded result is no longer current", async () => {
    await transferFixture(binary, async ({ http }) => {
      const task = await http.write("POST", at("source"), { title: "first" });
      const path = at("source", task.id);
      await http.write("PATCH", path, {
        from_version: 1,
        changes: { title: "second" },
      });
      await http.write("PATCH", path, {
        from_version: 2,
        changes: { title: "third" },
      });
      const edits = historyRows(
        (await http.call("GET", `${path}/history`, 200)).body,
      ).filter(({ event }) => event.kind === "TaskEdited");
      expect(edits).toHaveLength(2);
      const [firstEdit, secondEdit] = edits;

      // The second Edit changed the Task after the first one recorded it.
      const refused = await http.call("POST", `${path}/revert`, 409, {
        payload: { from_version: 3, seq: firstEdit?.seq },
      });
      expect(refused.body).toMatchObject({
        _tag: "Conflict",
        latest: { id: task.id, version: 3, title: "third" },
      });
      expect((await http.call("GET", path, 200)).body).toMatchObject({
        version: 3,
        title: "third",
      });

      const reverted = await http.write("POST", `${path}/revert`, {
        from_version: 3,
        seq: secondEdit?.seq,
      });
      expect(reverted).toMatchObject({ version: 4, title: "second" });
    });
  }, 20_000);

  it("keeps another Task's rejected attempt when it purges a Task", async () => {
    await transferFixture(binary, async ({ http }) => {
      const marker = `M63_OTHER_REJECTED_${randomBytes(8).toString("hex")}`;
      const erased = await http.write("POST", at("source"), {
        title: "purged Task",
      });
      const keeper = await http.write("POST", at("source"), {
        title: "surviving Task",
      });
      const keeperPath = at("source", keeper.id);
      await http.write("PATCH", keeperPath, {
        from_version: 1,
        changes: { title: "surviving Task edited" },
      });
      await http.call("PATCH", keeperPath, 409, {
        payload: { from_version: 1, changes: { title: marker } },
      });
      const keeperHistory = async () =>
        historyRows(
          (await http.call("GET", `${keeperPath}/history`, 200)).body,
        );
      const before = await keeperHistory();
      expect(
        before.filter(({ outcome }) => outcome === "rejected"),
      ).toHaveLength(1);
      expect(JSON.stringify(before)).toContain(marker);

      const erasedPath = at("source", erased.id);
      const deleted = await http.write(
        "DELETE",
        `${erasedPath}?from_version=1`,
      );
      await http.call("POST", `${erasedPath}/purge`, 200, {
        payload: { from_version: deleted.version },
      });

      const after = await keeperHistory();
      expect(after).toEqual(before);
      expect(JSON.stringify(after)).toContain(marker);
    });
  }, 20_000);
});

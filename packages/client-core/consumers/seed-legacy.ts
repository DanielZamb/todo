import assert from "node:assert/strict";
import { isAbsolute } from "node:path";
import { controlDatabase } from "../../../apps/server/test/fixtures/authority-provisioning.ts";

const db = process.env.TODO_DB;
assert.ok(db && isAbsolute(db) && db.startsWith(`${process.env.HOME}/`));
controlDatabase(db, (database) => {
  database
    .query("INSERT INTO profiles VALUES (?,?,?,?)")
    .run(
      "legacy-id",
      "L".repeat(8193),
      "2026-11-21T12:00:00Z",
      "2026-11-21T12:00:00Z",
    );
});

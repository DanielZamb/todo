import assert from "node:assert/strict";
import { Instant, Profile } from "@todo/domain";
import { Schema } from "effect";
import { controlDatabase } from "./authority-provisioning.ts";
import { profileDeletionEvent } from "./profile-deletion-record.ts";

const [path, mode] = process.argv.slice(2);
assert.ok(path);
if (mode === "fault") {
  controlDatabase(path, (db) => {
    const update = db.run(
      "UPDATE credentials SET expires_at = 'not-an-instant' WHERE name = 'fault-witness'",
    );
    assert.equal(update.changes, 1);
  });
} else {
  assert.equal(mode, "tombstone");
  controlDatabase(path, (db) =>
    db.transaction(() => {
      const profile = Schema.decodeUnknownSync(Profile)(
        db.query("SELECT * FROM profiles WHERE id = 'foreign'").get(),
      );
      const time = Schema.decodeUnknownSync(Instant)("2026-10-27T02:00:00Z");
      const ids = Schema.decodeUnknownSync(
        Schema.Array(Schema.Struct({ id: Schema.String })),
      )(
        db
          .query(
            "SELECT id FROM credentials WHERE profile = ? AND revoked_at IS NULL",
          )
          .all(profile.id),
      ).map(({ id }) => id);
      db.run(
        `INSERT INTO op_log(actor, profile, entity_version, event, outcome)
         VALUES ('scratch-owner', ?, 1, ?, 'committed')`,
        [profile.id, JSON.stringify(profileDeletionEvent(profile, time, ids))],
      );
      db.run(
        "UPDATE credentials SET revoked_at = ? WHERE profile = ? AND revoked_at IS NULL",
        [time, profile.id],
      );
    })(),
  );
}

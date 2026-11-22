import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { CalendarDate, Instant, ProfileId, TaskId } from "@todo/domain";
import {
  createAuthority,
  initializeOwnerAndProfile,
  loadPackagedEngine,
  openStore,
  readTaskList,
  type Store,
} from "@todo/store";
import { Effect, Schema } from "effect";
import { classifyProfile } from "../../../../packages/store/src/authority/profiles.ts";
import { resolveAuthority } from "../../../../packages/store/src/authority/resolve.ts";
import { committedProfileDeletion } from "../../../../packages/store/src/migrations/0007.ts";
import { withWriter } from "../../../../packages/store/src/sqlite/store.ts";
import { recordProfileDeletion } from "./profile-deletion-record.ts";

const path = process.argv[2];
if (!path) throw new Error("Expected a scratch database path");
const engine = loadPackagedEngine();
const now = Date.now;
const time = Schema.decodeUnknownSync(Instant)(new Date(now()).toISOString());
const day = Schema.decodeUnknownSync(CalendarDate)(time.slice(0, 10));
const work = ProfileId.make("work");
const foreign = ProfileId.make("foreign");
const absent = ProfileId.make("never-present");
const task = TaskId.make("first");
const passphrase = "classification scratch passphrase";

const useStore = <A>(run: (store: Store) => Promise<A>) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({ path, walByteLimit: 4 * 1024 * 1024 }),
        (store) => Effect.promise(() => run(store)),
      ),
    ),
  );

function list(store: Store, credential: string, profile: ProfileId) {
  return store.readCut((lease) => {
    const value = resolveAuthority(
      lease,
      { kind: "secret", secret: credential },
      { kind: "read", profile },
      now(),
    );
    if (value.kind === "denied") return value.refusal.kind;
    if (value.profile?.kind === "deleted") return "profile_deleted";
    if (value.profile?.kind !== "present") return "profile_absent";
    const result = readTaskList(
      lease,
      value.profile.profile.id,
      { order: "id" },
      { day },
    );
    assert.equal(result.ok, true, "present List");
    return "read";
  }).value;
}

function readKinds(store: Store, credential: string, profile: ProfileId) {
  const authority = createAuthority(store);
  const access = { credential, profile };
  return [
    list(store, credential, profile),
    authority.taskHistory(access, task).kind,
    authority.showTask(access, task).kind,
  ];
}

const lookup = `SELECT seq FROM op_log WHERE profile = ? AND ${committedProfileDeletion}
  ORDER BY seq DESC LIMIT 1`;

function raw<A>(run: (db: Database) => A) {
  const db = new Database(path);
  try {
    return run(db);
  } finally {
    db.close(true);
  }
}

const tombstone = await useStore(async (store) => {
  assert.deepEqual(
    await initializeOwnerAndProfile(store, { profile: work, passphrase }),
    {
      kind: "initialized",
      operation_position: { generation: "initial", seq: 1 },
    },
  );
  await initializeOwnerAndProfile(store, { profile: foreign });
  const authority = createAuthority(store);
  const session = await authority.signIn(passphrase);
  if (session.kind !== "issued")
    throw new Error("Scratch Owner Session refused");
  const secret = session.issued.credential;
  const scoped = authority.issueToken(secret, {
    name: "scoped",
    profile: work,
    scope: "read-only",
  });
  if (scoped.kind !== "issued") throw new Error("Scratch Access Token refused");
  const grant = authority.authorizeProfile({
    credential: secret,
    profile: work,
  });
  if (grant.kind !== "read") throw new Error("Expected a present Profile");
  const command = {
    kind: "CreateTask",
    id: task,
    title: "Scoped scratch Task",
  } as const;
  const write = (profile: ProfileId, title: string = command.title) =>
    authority.append({
      credential: secret,
      profile,
      occurredAt: time,
      generation: 1,
      command: { ...command, title },
    });
  assert.equal((await write(work)).kind, "Committed");
  assert.deepEqual(readKinds(store, secret, work), ["read", "read", "read"]);
  assert.deepEqual(
    readKinds(store, secret, absent),
    ["profile_absent", "profile_absent", "profile_absent"],
    "never-present Profile",
  );

  // This synthetic rejected spelling must not reserve or delete an id.
  withWriter(store, (writer) =>
    writer.run(
      `INSERT INTO op_log(actor, profile, entity_version, event, outcome, reason)
     VALUES ('scratch-owner', ?, 1, '{"kind":"ProfileDeleted"}', 'rejected', 'scratch')`,
      foreign,
    ),
  );
  const tombstone = recordProfileDeletion(store, grant.profile, time, [
    scoped.issued.id,
  ]);
  assert.deepEqual(
    readKinds(store, secret, work),
    ["profile_deleted", "profile_deleted", "profile_deleted"],
    "deleted Profile with a surviving Session",
  );
  assert.deepEqual(
    readKinds(store, scoped.issued.credential, work),
    ["auth_refused", "auth_refused", "auth_refused"],
    "revoked scoped Token",
  );
  assert.deepEqual(
    readKinds(store, secret, foreign),
    ["read", "read", "read"],
    "foreign Profile and rejected deletion",
  );
  assert.equal(authority.revalidate(grant.value).kind, "profile_deleted");
  assert.equal(
    createAuthority(store).revalidate(grant.value).kind,
    "auth_refused",
  );
  assert.deepEqual(await write(absent), { kind: "profile_absent" });
  // The refusal names who was refused: the credential's id and its kind.
  assert.deepEqual(await write(work, ""), {
    kind: "profile_deleted",
    actor: { id: session.issued.id, kind: "session" },
  });
  const deletedToken = authority.issueToken(secret, {
    name: "after-deletion",
    profile: work,
    scope: "read-only",
  });
  if (deletedToken.kind !== "auth_refused")
    throw new Error("Token issued for a deleted Profile");
  assert.equal(deletedToken.detail, "invalid_request");
  assert.deepEqual(await initializeOwnerAndProfile(store, { profile: work }), {
    kind: "initialized",
  });
  assert.deepEqual(await initializeOwnerAndProfile(store, { profile: work }), {
    kind: "initialized",
  });
  const replacement = store.readCut((lease) =>
    lease.all("SELECT id FROM profiles WHERE name = ? AND id <> ?", work, work),
  ).value;
  assert.equal(
    replacement.length,
    1,
    "reuse of the Profile name reserves the old id",
  );
  const [row] = replacement;
  const fresh = Schema.decodeUnknownSync(Schema.Struct({ id: ProfileId }))(
    row,
  ).id;
  assert.deepEqual(readKinds(store, secret, fresh), ["read", "read", "read"]);
  assert.deepEqual(
    store.readCut((lease) => classifyProfile(lease, work)).value,
    {
      kind: "deleted",
      seq: tombstone,
    },
  );
  return tombstone;
});

const withIndex = raw((db) => {
  const plan = db.query(`EXPLAIN QUERY PLAN ${lookup}`).all(work);
  assert.match(JSON.stringify(plan), /USING INDEX op_log_profile_deletions/);
  assert.deepEqual(db.query(lookup).get(work), { seq: tombstone });
  return plan;
});
raw((db) =>
  db.exec(`
    DROP INDEX op_log_profile_deletions;
    DROP INDEX tasks_visible_series;
    DROP TABLE series;
    DROP TABLE purged_tasks;
    DROP TABLE attachment_cleanup;
    DROP TRIGGER op_log_no_update;
    CREATE TRIGGER op_log_no_update BEFORE UPDATE ON op_log
      BEGIN SELECT RAISE(ABORT, 'op_log is append-only'); END;
    ALTER TABLE op_log DROP COLUMN actor_label;
    ALTER TABLE op_log DROP COLUMN actor_kind;
    PRAGMA user_version = 6;
  `),
);
const withoutIndex = raw((db) => {
  const plan = db.query(`EXPLAIN QUERY PLAN ${lookup}`).all(work);
  assert.match(JSON.stringify(plan), /USING INDEX op_log_profile_seq/);
  assert.deepEqual(db.query(lookup).get(work), { seq: tombstone });
  return plan;
});
await useStore(async (store) => {
  assert.deepEqual(
    store.readCut((lease) => classifyProfile(lease, work)).value,
    {
      kind: "deleted",
      seq: tombstone,
    },
  );
});
const rebuilt = raw((db) => {
  const plan = db.query(`EXPLAIN QUERY PLAN ${lookup}`).all(work);
  assert.deepEqual(db.query("PRAGMA user_version").get(), { user_version: 10 });
  assert.deepEqual(db.query(lookup).get(work), { seq: tombstone });
  assert.deepEqual(plan, withIndex);
  return plan;
});
console.log(
  JSON.stringify({
    engine: engine.version,
    tombstone,
    withIndex,
    withoutIndex,
    rebuilt,
  }),
);

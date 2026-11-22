import { Database } from "bun:sqlite";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { Instant, ProfileId, TaskId, Version } from "@todo/domain";
import { Effect } from "effect";
import {
  type Authority,
  append,
  createAuthority,
  initializeOwnerAndProfile,
  loadPackagedEngine,
  openStore,
  pruneExpiredCredentials,
  resetOwnerPassphrase,
  type Store,
} from "../../src/index.ts";
import { initialSchema } from "../../src/migrations/0001.ts";
import { taskProjectionSchema } from "../../src/migrations/0002.ts";
import { dependencyProjectionSchema } from "../../src/migrations/0003.ts";
import { taskMetadataSchema } from "../../src/migrations/0004.ts";
import { taskHistorySchema } from "../../src/migrations/0005.ts";
import { authoritySchema } from "../../src/migrations/0006.ts";
import { profileDeletionIndex } from "../../src/migrations/0007.ts";
import { migrateSeries } from "../../src/migrations/0008.ts";
import { purgeSchema } from "../../src/migrations/0009.ts";
import { allHistory, readTaskHistory } from "../../src/queries/task-history.ts";
import { restoreSnapshot } from "../../src/snapshots/restore.ts";
import { createOwnerSnapshot } from "../../src/sqlite/owner-snapshot.ts";

// Who an Operation log row says acted, one case per argument, each on its own
// scratch database. Time moves only when the fixture moves it.
const [mode, directory] = process.argv.slice(2);
if (!mode || !directory)
  throw new Error("Expected a case and a scratch directory");
const database = join(directory, "todo.db");
loadPackagedEngine();

const work = ProfileId.make("work");
const play = ProfileId.make("play");
const passphrase = "a history actor fixture passphrase";
const hour = 3_600_000;
const start = Date.parse("2026-11-21T12:00:00.000Z");
let time = start;
const now = () => time;
const tick = (ms = 2_000) => {
  time += ms;
};
const stamp = () => Instant.make(new Date(time).toISOString());

type Command = Parameters<Authority["append"]>[0]["command"];

function using<A>(body: (store: Store) => Promise<A>) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({ path: database, walByteLimit: 64 * 1024 * 1024 }),
        (store) => Effect.promise(() => body(store)),
      ),
    ),
  );
}

function raw<A>(use: (db: Database) => A, domainGuard = 1) {
  const db = new Database(database, { strict: true });
  try {
    chmodSync(database, 0o600);
    if (!("function" in db) || typeof db.function !== "function")
      throw new Error("SQLite domain write guard is unavailable");
    db.function("domain_write_allowed", () => domainGuard);
    db.function("purge_history_allowed", () => 0);
    return use(db);
  } finally {
    db.close(true);
  }
}

const generation = (store: Store) =>
  store.readCut(() => null).marker.generation;
const create = (id: string, title = id): Command => ({
  kind: "CreateTask",
  id: TaskId.make(id),
  title,
});

async function signedIn(authority: Authority) {
  tick();
  const result = await authority.signIn(passphrase);
  if (result.kind !== "issued") throw new Error("Expected a Session");
  return result.issued;
}

function token(
  authority: Authority,
  secret: string,
  name: string,
  options: {
    readonly scope?: "read-only" | "read-write";
    readonly ttl?: number;
  } = {},
) {
  tick();
  const result = authority.issueToken(secret, {
    name,
    profile: null,
    scope: options.scope ?? "read-write",
    ...(options.ttl === undefined
      ? {}
      : {
          expires_at: Instant.make(new Date(time + options.ttl).toISOString()),
        }),
  });
  if (result.kind !== "issued") throw new Error(`Expected Token ${name}`);
  return result.issued;
}

/** What an authorized write answered: its kind, and the refusal's own detail. */
async function write(
  store: Store,
  authority: Authority,
  credential: string,
  command: Command,
  target = work,
) {
  tick();
  const result = await authority.append({
    credential,
    profile: target,
    generation: generation(store),
    occurredAt: stamp(),
    command,
  });
  return "detail" in result ? `${result.kind}:${result.detail}` : result.kind;
}

type Described = {
  readonly kind: string;
  readonly action?: string;
  readonly detail?: string;
  readonly attempted_kind?: string;
  readonly original_kind?: string;
};
const describe = (event: Described) =>
  [
    event.kind,
    event.action ?? event.original_kind ?? event.attempted_kind,
    event.detail,
  ]
    .filter((part) => part !== undefined)
    .join(":");

/** Every row as the column holds it, with credential ids replaced by names. */
function rowsOf(store: Store, names: ReadonlyMap<string, string>) {
  return store
    .readCut((lease) =>
      lease.all(
        "SELECT seq, actor, actor_kind, actor_label, outcome, event FROM op_log ORDER BY seq",
      ),
    )
    .value.map((row) => {
      const stored = row as {
        actor: string;
        actor_kind: string;
        actor_label: string | null;
        outcome: string;
        event: string;
      };
      return [
        describe(JSON.parse(stored.event) as Described),
        stored.outcome,
        names.get(stored.actor) ?? stored.actor,
        stored.actor_kind,
        stored.actor_label,
      ];
    });
}

/** The same rows through the Store's History read: kind, and the label or "absent". */
function readsOf(store: Store) {
  return store
    .readCut((lease) => allHistory(lease))
    .value.map((entry) => [
      entry.seq,
      entry.actor_kind,
      "actor_label" in entry ? entry.actor_label : "absent",
    ]);
}

const taskRows = (store: Store, id: string) =>
  store
    .readCut((lease) => readTaskHistory(lease, work, TaskId.make(id)))
    .value.map((entry) => [
      entry.event.kind,
      entry.actor_kind,
      "actor_label" in entry ? entry.actor_label : "absent",
    ]);

const output = await (async () => {
  if (mode === "rows") return rows();
  if (mode === "profile") return profileRows();
  if (mode === "purge") return purgeRows();
  if (mode === "restore") return restoreRows();
  if (mode === "migrate") return migrate();
  throw new Error(`Unknown case: ${mode}`);
})();
console.log(JSON.stringify(output));

// A Session write, Token writes, an Owner row, refusals with and without a
// credential and the scheduler's cleanup; then a Token renamed and a Token
// deleted, whose rows keep the name they had.
async function rows() {
  const names = new Map<string, string>();
  const steps: [string, string][] = [];
  await using(async (store) => {
    await initializeOwnerAndProfile(
      store,
      { profile: "work", passphrase },
      now,
    );
    tick();
    const again = await initializeOwnerAndProfile(
      store,
      { profile: "work", passphrase },
      now,
    );
    steps.push(["second setup", again.kind]);
    const authority = createAuthority(store, { now });
    const session = await signedIn(authority);
    names.set(session.id, "session");
    const ci = token(authority, session.credential, "ci");
    const reader = token(authority, session.credential, "reader", {
      scope: "read-only",
    });
    const short = token(authority, session.credential, "short", { ttl: hour });
    names.set(ci.id, "token:ci");
    names.set(reader.id, "token:reader");
    names.set(short.id, "token:short");
    steps.push([
      "session create",
      await write(store, authority, session.credential, create("t1")),
    ]);
    steps.push([
      "ci create",
      await write(store, authority, ci.credential, create("t2")),
    ]);
    steps.push([
      "ci stale edit",
      await write(store, authority, ci.credential, {
        kind: "EditTask",
        id: TaskId.make("t2"),
        expectedVersion: Version.make(9),
        changes: { title: "stale" },
      }),
    ]);
    steps.push([
      "reader create",
      await write(store, authority, reader.credential, create("t4")),
    ]);
    steps.push([
      "unknown bearer create",
      await write(store, authority, `tok_${"0".repeat(64)}`, create("t5")),
    ]);
    steps.push([
      "short create",
      await write(store, authority, short.credential, create("t3")),
    ]);
    tick();
    steps.push([
      "revoke reader",
      authority.revokeToken(session.credential, "reader").kind,
    ]);
    steps.push([
      "revoked reader create",
      await write(store, authority, reader.credential, create("t6")),
    ]);
    // The 1-hour Token was issued seconds after `start`; a minute past the
    // hour is after its expiry and before every other credential's.
    time = start + hour + 60_000;
    steps.push(["cleanup", String(pruneExpiredCredentials(store, now))]);
  });
  // The Store has no rename; the Owner's Token is renamed under it.
  raw((db) =>
    db.run("UPDATE credentials SET name = 'ci-renamed' WHERE name = 'ci'"),
  );
  return using(async (store) => ({
    steps,
    rows: rowsOf(store, names),
    reads: readsOf(store),
    renamed: taskRows(store, "t2"),
    deleted: taskRows(store, "t3"),
    tokens: store
      .readCut((lease) =>
        lease.all(
          "SELECT name FROM credentials WHERE kind = 'token' ORDER BY name",
        ),
      )
      .value.map((row) => (row as { name: string }).name),
  }));
}

// A Profile deletion refused for a Token, refused for its visible Tasks, and done.
async function profileRows() {
  const names = new Map<string, string>();
  const steps: [string, string][] = [];
  return using(async (store) => {
    await initializeOwnerAndProfile(
      store,
      { profile: "work", passphrase },
      now,
    );
    await initializeOwnerAndProfile(store, { profile: "play" }, now);
    const authority = createAuthority(store, { now });
    const session = await signedIn(authority);
    names.set(session.id, "session");
    const ops = token(authority, session.credential, "ops");
    names.set(ops.id, "token:ops");
    steps.push([
      "create in play",
      await write(store, authority, session.credential, create("p1"), play),
    ]);
    const attempts = [
      ["token", ops.credential, false],
      ["session with visible tasks", session.credential, false],
      ["session with tasks", session.credential, true],
    ] as const;
    for (const [name, credential, withTasks] of attempts) {
      tick();
      const result = await authority.deleteProfile(
        { credential, profile: play },
        { with_tasks: withTasks, dry_run: false },
      );
      steps.push([name, result.kind]);
    }
    return { steps, rows: rowsOf(store, names), reads: readsOf(store) };
  });
}

// A Purge redacts what History said about a Task and leaves who acted.
async function purgeRows() {
  const names = new Map<string, string>();
  return using(async (store) => {
    await initializeOwnerAndProfile(
      store,
      { profile: "work", passphrase },
      now,
    );
    const authority = createAuthority(store, { now });
    const session = await signedIn(authority);
    names.set(session.id, "session");
    const steps: [string, string][] = [];
    steps.push([
      "create",
      await write(store, authority, session.credential, create("t1")),
    ]);
    steps.push([
      "delete",
      await write(store, authority, session.credential, {
        kind: "DeleteTask",
        id: TaskId.make("t1"),
        expectedVersion: Version.make(1),
      }),
    ]);
    const stored = store.readCut((lease) =>
      lease.all("SELECT version FROM tasks WHERE id = 't1'"),
    ).value[0] as { version: number };
    tick();
    const purged = await authority.appendPurge(
      {
        credential: session.credential,
        profile: work,
        task: TaskId.make("t1"),
        generation: generation(store),
      },
      { from_version: Version.make(stored.version) },
    );
    steps.push(["purge", purged.kind]);
    return { steps, rows: rowsOf(store, names), reads: readsOf(store) };
  });
}

// The Owner's reset and Restore, a Token write, and a trusted caller that names
// an actor and no credential.
async function restoreRows() {
  const names = new Map<string, string>();
  return using(async (store) => {
    await initializeOwnerAndProfile(
      store,
      { profile: "work", passphrase },
      now,
    );
    const authority = createAuthority(store, { now });
    const session = await signedIn(authority);
    names.set(session.id, "session");
    const ci = token(authority, session.credential, "ci");
    names.set(ci.id, "token:ci");
    const steps: [string, string][] = [];
    steps.push([
      "ci create",
      await write(store, authority, ci.credential, create("t1")),
    ]);
    tick();
    const trusted = await append(store, {
      actor: "scratch caller",
      profile: work,
      generation: generation(store),
      occurredAt: stamp(),
      command: create("t2"),
    });
    steps.push(["trusted create", trusted.kind]);
    tick();
    const reset = await resetOwnerPassphrase(
      store,
      { passphrase: "a second history actor passphrase" },
      now,
    );
    steps.push(["reset", reset.kind]);
    tick();
    const base = createOwnerSnapshot(store, "base", now);
    const restored = restoreSnapshot(store, base.id, { dryRun: false, now });
    steps.push(["restore", restored.seq_after > 0 ? "restored" : "none"]);
    return { steps, rows: rowsOf(store, names), reads: readsOf(store) };
  });
}

// A schema-9 database, built from the exported migrations and written with the
// old column list, migrates: its rows read as unknown, new rows say who acted,
// and the new columns refuse what the rules forbid.
async function migrate() {
  const at = "2026-11-21T11:00:00.000Z";
  raw((db) => {
    db.exec(initialSchema);
    db.exec(taskProjectionSchema);
    db.exec(dependencyProjectionSchema);
    db.exec(taskMetadataSchema);
    db.exec(taskHistorySchema);
    db.exec(authoritySchema);
    db.exec(profileDeletionIndex);
    migrateSeries(db);
    db.exec(purgeSchema);
    db.exec("PRAGMA application_id = 1414480975; PRAGMA user_version = 9");
    db.run("INSERT INTO profiles VALUES ('work', 'work', ?, ?)", [at, at]);
    const insert = (
      actor: string,
      outcome: "committed" | "rejected",
      event: object,
    ) =>
      db.run(
        `INSERT INTO op_log(actor, profile, entity_version, event, outcome, reason)
         VALUES (?, NULL, 1, ?, ?, ?)`,
        [
          actor,
          JSON.stringify({ entity_version: 1, occurred_at: at, ...event }),
          outcome,
          outcome === "rejected" ? "auth" : null,
        ],
      );
    insert("owner", "committed", {
      kind: "AuthChanged",
      action: "signIn",
      credential_id: null,
    });
    insert("anonymous", "rejected", {
      kind: "AuthAttemptRejected",
      action: "signIn",
      code: "auth",
      detail: "invalid_passphrase",
    });
    insert("scheduler", "committed", {
      kind: "AuthChanged",
      action: "cleanupExpired",
      credential_id: null,
    });
  });
  const columns = (db: Database) =>
    db
      .query(
        "SELECT name, type, \"notnull\", dflt_value FROM pragma_table_info('op_log') WHERE name LIKE 'actor%' ORDER BY cid",
      )
      .all();
  const before = raw((db) => ({
    version: db.query("PRAGMA user_version").get(),
    columns: columns(db),
  }));
  const first = await using(async (store) => {
    tick();
    await initializeOwnerAndProfile(
      store,
      { profile: "work", passphrase },
      now,
    );
    return { rows: rowsOf(store, new Map()), reads: readsOf(store) };
  });
  // The one row these attempts can add is a valid event, so it reads back.
  const attempted = JSON.stringify({
    entity_version: 1,
    occurred_at: at,
    kind: "AuthChanged",
    action: "issueToken",
    credential_id: null,
  });
  const refused = (actor_kind: string, actor_label: string | null) =>
    raw((db) => {
      try {
        db.run(
          `INSERT INTO op_log(actor, actor_kind, actor_label, entity_version, event, outcome)
           VALUES ('x', ?, ?, 1, ?, 'committed')`,
          [actor_kind, actor_label, attempted],
        );
        return "accepted";
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return message.startsWith("CHECK constraint failed")
          ? "CHECK"
          : message;
      }
    });
  const checks = {
    sessionWithLabel: refused("session", "ci"),
    tokenWithoutLabel: refused("token", null),
    tokenWithEmptyLabel: refused("token", ""),
    unlistedKind: refused("superuser", null),
    tokenWithLabel: refused("token", "ci"),
  };
  const after = raw((db) => ({
    version: db.query("PRAGMA user_version").get(),
    columns: columns(db),
    integrity: db.query("PRAGMA integrity_check").get(),
  }));
  // Opening it again migrates nothing and reads every row, the accepted one too.
  const reopened = await using(async (store) => readsOf(store));
  return { before, first, checks, after, reopened };
}

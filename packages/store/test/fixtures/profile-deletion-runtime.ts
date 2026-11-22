import { Database } from "bun:sqlite";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { createTask, Instant, ProfileId, TaskId } from "@todo/domain";
import {
  type Authority,
  createAuthority,
  initializeOwnerAndProfile,
  loadPackagedEngine,
  openStore,
  type Store,
} from "@todo/store";
import { Effect, Schema } from "effect";

// The Store's own Profile deletion, run on literal ids and a fixed clock.
const directory = process.argv[2];
if (!directory) throw new Error("Expected scratch directory");
const path = join(directory, "todo.db");
const snapshots = join(directory, "snapshots");
loadPackagedEngine();
const profile = Schema.decodeUnknownSync(ProfileId);
const taskId = Schema.decodeUnknownSync(TaskId);
const instant = Schema.decodeUnknownSync(Instant);
const base = Date.parse("2026-11-21T09:46:46.000Z");
let clock = base;
const now = () => clock;
const tick = () => {
  clock += 1000;
};

function useStore<A>(use: (store: Store) => A | Promise<A>) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({ path, walByteLimit: 4 * 1024 * 1024 }),
        (store) => Effect.promise(() => Promise.resolve(use(store))),
      ),
    ),
  );
}

const files = () => {
  try {
    return readdirSync(snapshots).sort();
  } catch {
    return [];
  }
};

type Row = {
  seq: number;
  actor: string;
  profile: string | null;
  outcome: string;
  reason: string | null;
  from_version: number | null;
  to_version: number | null;
  event: string;
};

const outcome = await useStore(async (store) => {
  const passphrase = "scratch Profile deletion passphrase";
  for (const [index, name] of ["work", "play", "zeta", "fail"].entries())
    await initializeOwnerAndProfile(
      store,
      index === 0 ? { profile: name, passphrase } : { profile: name },
      now,
    );
  const authority = createAuthority(store, { now });
  const session = await authority.signIn(passphrase);
  if (session.kind !== "issued") throw new Error("Expected a Session");
  const owner = session.issued.credential;
  const rows = (after: number) =>
    store.readCut((reader) =>
      reader.all(
        `SELECT seq, actor, profile, outcome, reason, from_version, to_version, event
         FROM op_log WHERE seq > ? ORDER BY seq`,
        after,
      ),
    ).value as Row[];
  const maxSeq = () => store.readCut(() => null).marker.seq;
  const scoped = (name: string, scope: string) => {
    const issued = authority.issueToken(owner, {
      name,
      profile: profile(scope),
      scope: "read-write",
    });
    if (issued.kind !== "issued") throw new Error("Expected a Token");
    return issued.issued;
  };
  const append =
    (scope: string) =>
    (command: Parameters<Authority["append"]>[0]["command"]) =>
      authority.append({
        credential: owner,
        profile: profile(scope),
        generation: 1,
        occurredAt: instant(new Date(clock).toISOString()),
        command,
      });
  const make = async (
    scope: string,
    id: string,
    title: string,
    depends_on: string[] = [],
  ) => {
    tick();
    const result = await createTask(
      taskId(id),
      {
        title,
        ...(depends_on.length
          ? { depends_on: depends_on.map((id) => taskId(id)) }
          : {}),
      },
      append(scope),
    );
    if (result.kind !== "Committed") throw new Error(`Task ${id} refused`);
  };

  // Case 1: the dependent has the smaller id, so it is deleted first and the edge goes with it.
  await make("work", "t-b", "blocker");
  await make("work", "t-a", "dependent", ["t-b"]);
  await make("work", "t-c", "alone");
  await make("play", "p-1", "elsewhere");
  // Case 2: the blocker has the smaller id; deleting it bumps its dependent's Version.
  await make("zeta", "a-blocker", "blocker");
  await make("zeta", "b-dependent", "dependent", ["a-blocker"]);
  // Case 3: atomicity.
  await make("fail", "f-1", "kept");
  await make("fail", "f-2", "kept too");
  const workToken = scoped("work-token", "work");
  const zetaToken = scoped("zeta-token", "zeta");
  const failToken = scoped("fail-token", "fail");

  const results: Record<string, unknown> = {};
  const remove = (scope: string, secret = owner, dry_run = false) => {
    tick();
    return authority.deleteProfile(
      { credential: secret, profile: profile(scope) },
      { with_tasks: true, dry_run },
    );
  };

  // A Token is refused before anything is written, and takes no Snapshot.
  const beforeToken = { seq: maxSeq(), files: files() };
  const refused = await remove("fail", failToken.credential);
  results.token = {
    kind: refused.kind,
    detail: "detail" in refused ? refused.detail : null,
    files: files().length - beforeToken.files.length,
    rows: rows(beforeToken.seq).map(({ event, outcome }) => ({
      kind: (JSON.parse(event) as { kind: string }).kind,
      outcome,
    })),
  };

  // Case 1 and Case 2.
  const cut1 = maxSeq();
  const first = await remove("work");
  results.work = {
    kind: first.kind,
    report: first.kind === "deleted" ? first.report : null,
    cut: cut1,
    rows: rows(cut1),
    files: files().length,
  };
  const cut2 = maxSeq();
  const second = await remove("zeta");
  results.zeta = {
    kind: second.kind,
    report: second.kind === "deleted" ? second.report : null,
    cut: cut2,
    rows: rows(cut2),
  };
  void workToken;
  void zetaToken;

  // Atomicity: the tombstone cannot be inserted, after every Task Delete succeeded.
  const trap = new Database(path, { readwrite: true, strict: true });
  trap.exec(
    `CREATE TRIGGER m65_no_tombstone BEFORE INSERT ON op_log
     WHEN json_extract(NEW.event, '$.kind') = 'ProfileDeleted'
     BEGIN SELECT RAISE(ABORT, 'injected failure'); END;`,
  );
  const cut3 = maxSeq();
  const filesBefore = files();
  const stateBefore = store.readCut((reader) => ({
    tasks: reader.all(
      "SELECT id, json_extract(payload, '$.deleted_at') AS deleted_at, version FROM tasks WHERE profile_id = 'fail' ORDER BY id",
    ),
    revoked: reader.all(
      "SELECT revoked_at FROM credentials WHERE name = 'fail-token'",
    ),
    live: reader.all(
      "SELECT 1 FROM op_log WHERE profile = 'fail' AND json_extract(event, '$.kind') = 'ProfileDeleted'",
    ),
  })).value;
  let failure: string | null = null;
  try {
    await remove("fail");
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  const stateAfter = store.readCut((reader) => ({
    tasks: reader.all(
      "SELECT id, json_extract(payload, '$.deleted_at') AS deleted_at, version FROM tasks WHERE profile_id = 'fail' ORDER BY id",
    ),
    revoked: reader.all(
      "SELECT revoked_at FROM credentials WHERE name = 'fail-token'",
    ),
    live: reader.all(
      "SELECT 1 FROM op_log WHERE profile = 'fail' AND json_extract(event, '$.kind') = 'ProfileDeleted'",
    ),
  })).value;
  results.rolledBack = {
    failure,
    seqSame: maxSeq() === cut3,
    stateSame: JSON.stringify(stateAfter) === JSON.stringify(stateBefore),
    filesLeft: files().filter((name) => !filesBefore.includes(name)),
  };
  trap.exec("DROP TRIGGER m65_no_tombstone");
  trap.close(true);
  // Without the fault the same deletion commits and leaves its own Snapshot.
  const retry = await remove("fail");
  results.retry = {
    kind: retry.kind,
    newFiles: files().filter((name) => !filesBefore.includes(name)).length,
    rows: rows(cut3).map(
      ({ event }) => (JSON.parse(event) as { kind: string }).kind,
    ),
  };
  return results;
});
console.log(JSON.stringify(outcome));

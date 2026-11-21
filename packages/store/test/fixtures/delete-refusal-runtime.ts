import {
  createTask,
  type DeleteTaskInput,
  deleteTask,
  editTask,
  Instant,
  ProfileId,
  TaskId,
  Version,
} from "@todo/domain";
import {
  type AppendObserver,
  type Authority,
  type AuthorizedAppendResult,
  createAuthority,
  initializeOwnerAndProfile,
  loadPackagedEngine,
  openStore,
  type Store,
} from "@todo/store";
import { Effect, Schema } from "effect";

const databasePath = process.argv[2];
if (!databasePath) throw new Error("Expected scratch database path");
const path = databasePath;

const engine = loadPackagedEngine();
const profile = Schema.decodeUnknownSync(ProfileId)("work");
const taskId = Schema.decodeUnknownSync(TaskId);
const version = Schema.decodeUnknownSync(Version);
const instant = Schema.decodeUnknownSync(Instant);
const blocker = taskId("blocker");
const dependent = taskId("dependent");
const createdAt = instant("2026-11-21T09:46:46.000Z");
const noApprovalAt = instant("2026-11-21T09:47:14.000Z");
const conflictAt = instant("2026-11-21T09:48:15.000Z");
const changedAt = instant("2026-11-21T09:49:16.000Z");
const now = () => Date.parse(createdAt);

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

function committed(result: AuthorizedAppendResult) {
  if (result.kind !== "Committed") throw new Error("Expected committed Task");
  return result;
}

type Phases = Parameters<AppendObserver>[0];

const outcome = await useStore(async (store) => {
  const passphrase = "scratch Store fixture passphrase";
  const initialized = await initializeOwnerAndProfile(
    store,
    { profile, passphrase },
    now,
  );
  if (initialized.kind !== "initialized")
    throw new Error("Expected scratch Owner and Profile");
  const authority = createAuthority(store, { now });
  const session = await authority.signIn(passphrase);
  if (session.kind !== "issued") throw new Error("Expected scratch Session");
  const token = authority.issueToken(session.issued.credential, {
    name: "delete-writer",
    profile,
    scope: "read-write",
  });
  if (token.kind !== "issued") throw new Error("Expected scoped Access Token");
  const access = { profile, credential: token.issued.credential };

  const writes: number[] = [];
  function bind(
    occurredAt: typeof createdAt,
    phases: Phases[],
    generation = 1,
    credential = access.credential,
  ) {
    return (command: Parameters<Authority["append"]>[0]["command"]) =>
      authority.append(
        {
          ...access,
          credential,
          generation,
          occurredAt,
          command,
          observe: (sample) => phases.push(sample),
        },
        () => {
          writes.push(store.readCut(() => null).marker.seq);
        },
      );
  }

  const setup = bind(createdAt, []);
  committed(await createTask(blocker, { title: "Blocker" }, setup));
  committed(
    await createTask(
      dependent,
      { title: "Dependent", depends_on: [blocker] },
      setup,
    ),
  );
  const edited = committed(
    await editTask(
      blocker,
      { from_version: version(1), changes: { title: "Current blocker" } },
      setup,
    ),
  );

  const attempt = async (
    occurredAt: typeof createdAt,
    input: DeleteTaskInput,
    generation = 1,
    credential = access.credential,
  ) => {
    const phases: Phases[] = [];
    const result = await deleteTask(
      blocker,
      input,
      bind(occurredAt, phases, generation, credential),
    );
    return { result, phases };
  };
  const noApproval = await attempt(noApprovalAt, { from_version: version(2) });
  const stale = await attempt(conflictAt, {
    from_version: version(1),
    with_dependencies: true,
  });
  const changed = await attempt(changedAt, {
    from_version: version(1),
    with_dependencies: true,
    dependency_fingerprint: "0".repeat(64),
  });
  const preview = await attempt(changedAt, {
    from_version: version(2),
    dry_run: true,
  });
  const stalePreview = await attempt(changedAt, {
    from_version: version(1),
    with_dependencies: true,
    dry_run: true,
  });
  const beforeFences = store.readCut(() => null).marker;
  const staleGeneration = await attempt(
    changedAt,
    { from_version: version(1) },
    2,
  );
  const unauthorized = await attempt(
    changedAt,
    { from_version: version(1) },
    2,
    "invalid-token",
  );

  return {
    access,
    actor: token.issued.id,
    edited,
    noApproval,
    stale,
    changed,
    preview,
    stalePreview,
    beforeFences,
    staleGeneration,
    unauthorized,
    writes,
  };
});

const { access, ...evidence } = outcome;
const reopened = await useStore((store) => {
  const authority = createAuthority(store, { now });
  const history = authority.taskHistory(access, blocker);
  if (history.kind !== "read") throw new Error("Expected authorized History");
  const show = authority.showTask(access, blocker);
  if (show.kind !== "read") throw new Error("Expected authorized Task");
  return { history: history.value, marker: history.marker, task: show.value };
});
console.log(JSON.stringify({ engine, ...evidence, reopened }));

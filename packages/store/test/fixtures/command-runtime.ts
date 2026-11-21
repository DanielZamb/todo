import { Database } from "bun:sqlite";
import {
  type CreateTaskInput,
  createTask,
  type DeleteTaskInput,
  deleteTask,
  type EditTaskInput,
  editTask,
  Instant,
  ProfileId,
  Task,
  type TaskAppend,
  TaskId,
  type TaskWriteResult,
  transitionTask,
  Version,
} from "@todo/domain";
import { decodeSpanSample } from "@todo/profiler";
import {
  type AppendObserver,
  append,
  createAuthority,
  loadPackagedEngine,
  openStore,
  type Store,
} from "@todo/store";
import { Effect, Schema } from "effect";

const [scenario, databasePath] = process.argv.slice(2);
if (!databasePath) throw new Error("Expected scratch database path");
const path = databasePath;
const engine = loadPackagedEngine();
const profileId = Schema.decodeUnknownSync(ProfileId);
const work = profileId("work");
const personal = profileId("personal");
const id = Schema.decodeUnknownSync(TaskId);
const version = Schema.decodeUnknownSync(Version);
const instant = Schema.decodeUnknownSync(Instant);
const createdAt = instant("2026-11-21T09:46:46Z");
const time = instant("2026-11-21T09:47:14Z");
const later = instant("2026-11-21T09:48:15Z");
const actor = "command caller";

function read(store: Store) {
  return store.readCut((lease) => ({
    tasks: lease.all(
      "SELECT id, profile_id, version, json_extract(payload, '$.status') AS status, json_extract(payload, '$.title') AS title, json_extract(payload, '$.completed_at') AS completed_at, json_extract(payload, '$.deleted_at') AS deleted_at FROM tasks ORDER BY id",
    ),
    edges: lease.all(
      "SELECT profile_id, dependent_id, blocker_id FROM task_dependencies ORDER BY profile_id, dependent_id, blocker_id",
    ),
    history: lease.all(
      "SELECT seq, profile, entity_version, from_version, to_version, outcome, reason, event FROM op_log ORDER BY seq",
    ),
  }));
}

const wakes: number[] = [];
const wake = (store: Store) => () => {
  wakes.push(read(store).marker.seq);
};
const spanRecords: unknown[] = [];
const observe: AppendObserver = (sample) => {
  spanRecords.push({
    ...sample,
    decoded: decodeSpanSample(sample)._tag === "Some",
  });
};

function useStore<A>(run: (store: Store) => A | Promise<A>) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* openStore({
          path,
          walByteLimit: 4 * 1024 * 1024,
        });
        return yield* Effect.promise(() => Promise.resolve(run(store)));
      }),
    ),
  );
}

function commands(
  store: Store,
  scope = work,
  occurredAt = time,
  generation = 1,
) {
  const bound: TaskAppend = (command) =>
    append(
      store,
      { actor, profile: scope, generation, occurredAt, command, observe },
      wake(store),
    );
  return {
    create: (
      task: string,
      input: CreateTaskInput = { title: `Task ${task}` },
    ) => createTask(id(task), input, bound),
    edit: (task: string, expected: number, changes: EditTaskInput["changes"]) =>
      editTask(id(task), { from_version: version(expected), changes }, bound),
    transition: (
      task: string,
      expected: number,
      action: "complete" | "cancel" | "reopen",
    ) =>
      transitionTask(
        id(task),
        { from_version: version(expected), action },
        bound,
      ),
    delete: (
      task: string,
      expected: number,
      input: Omit<DeleteTaskInput, "from_version"> = {},
    ) =>
      deleteTask(
        id(task),
        { from_version: version(expected), ...input },
        bound,
      ),
  };
}

function raw(run: (db: Database) => void) {
  const db = new Database(path, { strict: true });
  try {
    db.exec("PRAGMA foreign_keys = ON");
    if (!("function" in db) || typeof db.function !== "function")
      throw new Error("Missing SQLite function support");
    db.function("domain_write_allowed", () => 1);
    run(db);
  } finally {
    db.close(true);
  }
}

function seed(
  status: "snoozed" | "open",
  name: string,
  occurrence: object | null,
) {
  const task = Schema.decodeUnknownSync(Task)({
    id: name,
    profile_id: work,
    status,
    title: `Task ${name}`,
    description: null,
    project_id: null,
    tags: [],
    priority: "P3",
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "manual",
    occurrence,
    created_at: createdAt,
    updated_at: createdAt,
    completed_at: null,
    deleted_at: null,
    version: 1,
  });
  raw((db) =>
    db
      .prepare("INSERT INTO tasks (id, profile_id, payload) VALUES (?, ?, ?)")
      .run(task.id, task.profile_id, JSON.stringify(task)),
  );
}

function applied(result: TaskWriteResult) {
  if (result.kind !== "Committed") throw new Error(JSON.stringify(result));
  return result;
}

function add(
  store: Store,
  dependent: string,
  blocker: string,
  expected: number,
  scope = work,
) {
  return append(
    store,
    {
      actor,
      generation: 1,
      profile: scope,
      occurredAt: time,
      command: {
        kind: "AddDependency",
        dependent_id: id(dependent),
        blocker_id: id(blocker),
        expectedVersion: version(expected),
      },
    },
    wake(store),
  );
}

async function edits() {
  return useStore(async (store) => {
    const created = applied(await commands(store, work, createdAt).create("A"));
    applied(await commands(store, personal, createdAt).create("foreign"));
    const caller = commands(store);
    const start = Promise.withResolvers<void>();
    const first = start.promise.then(() =>
      caller.edit("A", created.task.version, { title: "Winning edit" }),
    );
    const second = start.promise.then(() =>
      caller.transition("A", created.task.version, "complete"),
    );
    start.resolve();
    return {
      created,
      proposals: await Promise.all([first, second]),
      stale: await caller.edit("A", 1, { description: "stale" }),
      foreign: [
        await caller.edit("foreign", 1, { title: "Secret edit" }),
        await caller.transition("foreign", 1, "complete"),
        await caller.delete("foreign", 1),
        await caller.delete("foreign", 1, { dry_run: true }),
      ],
    };
  });
}

const missingId = "08020321-1e05-4dcb-be8c-9b69eb14f051";
const privateChanges = { title: "Missing Edit private proposal" };

async function missingTarget() {
  return useStore(async (store) => {
    const caller = commands(store);
    return [
      await caller.edit(missingId, 1, privateChanges),
      await caller.delete(missingId, 1),
      await caller.transition(missingId, 1, "complete"),
      await caller.transition(missingId, 1, "cancel"),
      await caller.transition(missingId, 1, "reopen"),
    ];
  });
}

async function missingTargetAdmission() {
  return useStore(async (store) => {
    applied(await commands(store, personal, createdAt).create("foreign"));
    const caller = commands(store);
    applied(await caller.create("deleted"));
    applied(await caller.delete("deleted", 1));
    const authority = createAuthority(store, { now: () => Date.parse(time) });
    return {
      foreign: await caller.edit("foreign", 1, privateChanges),
      deleted: await caller.edit("deleted", 1, privateChanges),
      stale: await commands(store, work, time, 2).edit(
        missingId,
        1,
        privateChanges,
      ),
      absentProfile: await commands(store, profileId("absent")).edit(
        missingId,
        1,
        privateChanges,
      ),
      unauthorized: await editTask(
        id(missingId),
        { from_version: version(1), changes: privateChanges },
        (command) =>
          authority.append({
            credential: "invalid-token",
            profile: work,
            generation: 2,
            occurredAt: time,
            command,
          }),
      ),
    };
  });
}

async function lifecycle() {
  seed("snoozed", "snoozed", null);
  seed("open", "orphan", {
    id: "occ-1",
    series_id: "series-1",
    date: "2026-11-21",
  });
  return useStore(async (store) => {
    const caller = commands(store);
    applied(await commands(store, work, createdAt).create("A"));
    const openReopen = await caller.transition("A", 1, "reopen");
    const complete = await caller.transition("A", 1, "complete");
    const staleCancel = await caller.transition("A", 1, "cancel");
    const closedComplete = await caller.transition("A", 2, "complete");
    const closedCancel = await caller.transition("A", 2, "cancel");
    const reopen = await commands(store, work, later).transition(
      "A",
      2,
      "reopen",
    );
    const cancel = await caller.transition("A", 3, "cancel");
    const repeatCancel = await caller.transition("A", 4, "cancel");
    const reopenCancelled = await caller.transition("A", 4, "reopen");
    const openSnoozed = await caller.transition("snoozed", 1, "reopen");
    const orphan = [
      await caller.transition("orphan", 1, "complete"),
      await caller.transition("orphan", 1, "cancel"),
    ];
    return {
      openReopen,
      complete,
      staleCancel,
      closedComplete,
      closedCancel,
      reopen,
      cancel,
      repeatCancel,
      reopenCancelled,
      openSnoozed,
      orphan,
    };
  });
}

async function statusGraph() {
  return useStore(async (store) => {
    const initial = commands(store, work, createdAt);
    applied(await initial.create("A"));
    applied(await initial.create("B"));
    applied(await initial.create("C"));
    await add(store, "C", "A", 1);
    await add(store, "B", "A", 1);
    const caller = commands(store);
    const blocked = await caller.transition("B", 2, "complete");
    const closedBlocker = await caller.transition("A", 1, "cancel");
    const completeC = await caller.transition("C", 2, "complete");
    const completeB = await caller.transition("B", 2, "complete");
    const stale = await caller.transition("A", 1, "reopen");
    const reopening = await caller.transition("A", 2, "reopen");
    return { blocked, closedBlocker, completeC, completeB, stale, reopening };
  });
}

async function reviewedDelete() {
  return useStore(async (store) => {
    const initial = commands(store, work, createdAt);
    for (const task of ["A", "B", "C", "D", "T"])
      applied(await initial.create(task));
    const outside = commands(store, personal, createdAt);
    applied(await outside.create("X"));
    applied(await outside.create("Y"));
    await add(store, "Y", "X", 1, personal);
    await add(store, "T", "A", 1);
    await add(store, "B", "T", 1);
    const caller = commands(store);
    const first = await caller.delete("T", 2, { dry_run: true });
    if (first.kind !== "Preview") return { first };
    const afterFirst = read(store).marker;
    await caller.edit("D", 1, { title: "Unrelated edit" });
    await caller.edit("B", 2, { title: "Neighbor edit" });
    const original = { dependency_fingerprint: first.dependency_fingerprint };
    const afterEdits = await caller.delete("T", 2, {
      ...original,
      dry_run: true,
    });
    const afterSecond = read(store).marker;
    await add(store, "C", "T", 1);
    const change = await caller.delete("T", 2, {
      ...original,
      with_dependencies: true,
    });
    const changePreview = await caller.delete("T", 1, {
      ...original,
      dry_run: true,
    });
    const absentApproval = await caller.delete("T", 1);
    const refreshed = await caller.delete("T", 2, { dry_run: true });
    if (refreshed.kind !== "Preview") {
      return {
        first,
        afterFirst,
        afterEdits,
        afterSecond,
        change,
        changePreview,
        absentApproval,
        refreshed,
      };
    }
    const fingerprint = {
      dependency_fingerprint: refreshed.dependency_fingerprint,
    };
    const stalePreview = await caller.delete("T", refreshed.task.version, {
      ...fingerprint,
      dry_run: true,
    });
    const staleConfirm = await caller.delete("T", refreshed.task.version, {
      ...fingerprint,
      with_dependencies: true,
    });
    const beforeConfirmation = read(store);
    const confirmed = await commands(store, work, later).delete(
      "T",
      refreshed.confirm_from_version,
      { ...fingerprint, with_dependencies: true },
    );
    return {
      first,
      afterFirst,
      afterEdits,
      afterSecond,
      change,
      changePreview,
      absentApproval,
      refreshed,
      stalePreview,
      staleConfirm,
      beforeConfirmation,
      confirmed,
    };
  });
}

async function simpleDelete() {
  return useStore(async (store) => {
    applied(await commands(store, work, createdAt).create("A"));
    const caller = commands(store);
    const staleGeneration = await commands(store, work, time, 2).delete(
      "A",
      1,
      { dry_run: true },
    );
    const first = await caller.delete("A", 1, { dry_run: true });
    const afterPreview = read(store).marker;
    const committed = await caller.delete("A", 1);
    const hidden = [
      await caller.transition("A", 2, "cancel"),
      await caller.delete("A", 2, { dry_run: true }),
    ];
    return { staleGeneration, first, afterPreview, committed, hidden };
  });
}

async function failedDelete() {
  await useStore(async (store) => {
    const initial = commands(store, work, createdAt);
    applied(await initial.create("A"));
    applied(await initial.create("B"));
    await add(store, "B", "A", 1);
  });
  raw((db) =>
    db.exec(`
    CREATE TRIGGER omit_neighbor BEFORE UPDATE ON tasks
    WHEN OLD.id = 'B' BEGIN SELECT RAISE(IGNORE); END;
  `),
  );
  const result = await useStore((store) =>
    commands(store).delete("A", 1, { with_dependencies: true }),
  );
  return result.kind === "Failed"
    ? { kind: result.kind, stage: result.stage, message: String(result.cause) }
    : result;
}

// Profile creation is outside the four commands under test.
await useStore(() => undefined);
raw((db) => {
  const insert = db.prepare("INSERT INTO profiles VALUES (?, ?, ?, ?)");
  for (const profile of [work, personal])
    insert.run(profile, profile, createdAt, createdAt);
});

const run = new Map<string, () => Promise<unknown>>([
  ["edits", edits],
  ["missing-target", missingTarget],
  ["missing-target-admission", missingTargetAdmission],
  ["lifecycle", lifecycle],
  ["status-graph", statusGraph],
  ["reviewed-delete", reviewedDelete],
  ["simple-delete", simpleDelete],
  ["failed-delete", failedDelete],
]).get(scenario ?? "");
if (!run) throw new Error("Unknown scenario");
const results = await run();
const reopened = await useStore(read);
console.log(
  JSON.stringify({ engine, results, reopened, wakes, spans: spanRecords }),
);

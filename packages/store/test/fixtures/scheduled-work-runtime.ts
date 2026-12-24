import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  type CreateTaskInput,
  createTask,
  deleteTask,
  type EditTaskInput,
  editTask,
  Instant,
  ProfileId,
  Task,
  type TaskAppend,
  TaskId,
  TaskTime,
  type TaskWriteResult,
  transitionTask,
  Version,
} from "@todo/domain";
import { Effect, Schema } from "effect";
import {
  append,
  initializeOwnerAndProfile,
  loadPackagedEngine,
  nextScheduledWake,
  openStore,
  type StorageObservation,
  type Store,
  scheduledWork,
} from "../../src/index.ts";

const directory = process.argv[2];
if (!directory) throw new Error("Expected a scratch directory");
const path = join(directory, "todo.db");
const witnessDirectory = join(directory, "witness");
mkdirSync(witnessDirectory, { mode: 0o700 });
loadPackagedEngine();

const work = ProfileId.make("work");
const other = ProfileId.make("other");
const passphrase = "one private scheduled work fixture passphrase";
const id = (name: string) => TaskId.make(name);
const instant = (value: string) => Instant.make(value);
const at = (utc: string, time_zone: string) =>
  Schema.decodeUnknownSync(TaskTime)({ kind: "instant", utc, time_zone });
const date = (value: string) =>
  Schema.decodeUnknownSync(TaskTime)({ kind: "date", date: value });

// Time moves only when the fixture moves it, so nothing here sleeps.
const start = Date.parse("2026-11-21T12:00:00.000Z");
const hour = 3_600_000;
let time = start;
const now = () => time;
const iso = (value: number | null) =>
  value === null ? null : new Date(value).toISOString();

const writes: StorageObservation[] = [];
const observe = (sample: StorageObservation) => {
  if (sample.operation === "write" && sample.stage === "wal.begin")
    writes.push(sample);
};

const sequence = (store: Store) => store.readCut(() => null).marker.seq;

function commands(store: Store, scope = work) {
  const bound: TaskAppend = (command) =>
    append(store, {
      actor: "owner fixture",
      profile: scope,
      generation: store.readCut(() => null).marker.generation,
      occurredAt: instant(new Date(time).toISOString()),
      command,
    });
  const committed = async (result: Promise<TaskWriteResult>) => {
    const done = await result;
    if (done.kind !== "Committed") throw new Error(JSON.stringify(done));
    return done;
  };
  return {
    create: (
      name: string,
      title: string,
      fields: Omit<CreateTaskInput, "title"> = {},
    ) => committed(createTask(id(name), { title, ...fields }, bound)),
    complete: (name: string, expected: number) =>
      committed(
        transitionTask(
          id(name),
          { from_version: Version.make(expected), action: "complete" },
          bound,
        ),
      ),
    delete: (name: string, expected: number) =>
      committed(
        deleteTask(id(name), { from_version: Version.make(expected) }, bound),
      ),
    edit: (name: string, expected: number, changes: EditTaskInput["changes"]) =>
      committed(
        editTask(
          id(name),
          { from_version: Version.make(expected), changes },
          bound,
        ),
      ),
  };
}

// The job of each Store, which between passes keeps what the last one found.
const jobs = new WeakMap<Store, ReturnType<typeof scheduledWork>>();
function jobOf(store: Store) {
  const job = jobs.get(store) ?? scheduledWork(store, now);
  jobs.set(store, job);
  return job;
}

// One pass: what it did, how many rows it appended and how many Writer
// transactions it took.
function pass(store: Store) {
  const job = jobOf(store);
  const before = sequence(store);
  const begun = writes.length;
  const done = job.run();
  if (job.next() !== nextScheduledWake(store, now))
    throw new Error("The job kept a wake that is no longer the next one");
  return {
    ...done,
    rows: sequence(store) - before,
    writers: writes.length - begun,
  };
}

// The rows the scheduler wrote, with a TaskReopened shown by the two Task
// states it joins and a ReminderFired whole.
function scheduled(store: Store) {
  return store
    .readCut((lease) =>
      lease.all(
        `SELECT seq, actor, actor_kind, actor_label, profile, from_version,
                to_version, outcome, reason, event
           FROM op_log WHERE actor = 'scheduler' ORDER BY seq`,
      ),
    )
    .value.map((row) => {
      const { seq, event, ...columns } = row as {
        seq: number;
        event: string;
      };
      const parsed = JSON.parse(event);
      const shown =
        parsed.kind === "TaskReopened"
          ? {
              kind: parsed.kind,
              entity_version: parsed.entity_version,
              occurred_at: parsed.occurred_at,
              before: stateOf(parsed.before),
              after: stateOf(parsed.after),
            }
          : parsed;
      return { seq, ...columns, event: shown };
    });
}

// A stored Task in an event carries its Version as `row_version`.
function stateOf(task: {
  id: string;
  status: string;
  row_version: number;
  completed_at: string | null;
  updated_at: string;
}) {
  const { id, status, row_version, completed_at, updated_at } = task;
  return { id, status, version: row_version, completed_at, updated_at };
}

function useStore<A>(file: string, run: (store: Store) => Promise<A>) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({ path: file, walByteLimit: 64 * 1024 * 1024, observe }),
        (store) => Effect.promise(() => run(store)),
      ),
    ),
  );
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

// How a snoozed Task enters a Store today: from an import or from data older
// than this Store. The fixture plants such Tasks in the projection, as the
// command fixture does.
function plant(name: string, status: "open" | "snoozed", fields: object) {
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
    occurrence: null,
    created_at: "2026-11-21T09:00:00Z",
    updated_at: "2026-11-21T09:00:00Z",
    completed_at: null,
    deleted_at: null,
    version: 1,
    ...fields,
  });
  raw((db) =>
    db
      .prepare("INSERT INTO tasks (id, profile_id, payload) VALUES (?, ?, ?)")
      .run(task.id, task.profile_id, JSON.stringify(task)),
  );
}

// A reminder already recorded for a Task in another Profile than the one it is
// in now, as a Task that was moved keeps the reminders it already had.
function plantReminder(profile: string, task: string, due_at: string) {
  const event = {
    kind: "ReminderFired",
    entity_version: 1,
    occurred_at: "2026-11-21T10:00:00.000Z",
    task_id: task,
    due_at,
    task_version: 1,
    title: `Task ${task}`,
  };
  raw((db) =>
    db
      .prepare(
        `INSERT INTO op_log(actor, actor_kind, profile, entity_version, event, outcome)
         VALUES ('scheduler', 'scheduler', ?, 1, ?, 'committed')`,
      )
      .run(profile, JSON.stringify(event)),
  );
}

const result: Record<string, unknown> = {};

// 1: a Store with nothing scheduled does nothing and takes no Writer.
await useStore(path, async (store) => {
  const owner = await initializeOwnerAndProfile(
    store,
    { profile: work, passphrase },
    now,
  );
  if (owner.kind !== "initialized") throw new Error("Expected an Owner");
  const second = await initializeOwnerAndProfile(
    store,
    { profile: other },
    now,
  );
  if (second.kind !== "initialized")
    throw new Error("Expected a second Profile");
  result.empty = { ...pass(store), next: nextScheduledWake(store, now) };
});

// Snoozed Tasks: one past, one due in an hour, one on a date, one past and due.
plant("late", "snoozed", {
  scheduled_at: at("2026-11-21T11:00:00Z", "America/Bogota"),
});
plant("sleeper", "snoozed", {
  scheduled_at: at("2026-11-21T13:00:00Z", "America/Bogota"),
});
plant("dated", "snoozed", { scheduled_at: date("2026-11-21") });
plant("both", "snoozed", {
  scheduled_at: at("2026-11-21T11:30:00Z", "America/Bogota"),
  due_at: at("2026-11-21T11:45:00Z", "America/Bogota"),
});
// An open Task whose reminder is recorded in the other Profile.
plant("moved", "open", { due_at: at("2026-11-21T10:00:00Z", "UTC") });
plantReminder("other", "moved", "2026-11-21T10:00:00.000Z");

await useStore(path, async (store) => {
  const work_ = commands(store);
  const elsewhere = commands(store, other);
  // The witness Task: a due time of 00:05 on the 21st in Kiritimati (UTC+14).
  await work_.create("due", "Due today", {
    due_at: at("2026-11-20T10:05:00Z", "Pacific/Kiritimati"),
  });
  await work_.create("ahead", "Ahead", {
    due_at: at("2026-11-21T14:00:00Z", "America/Bogota"),
  });
  await work_.create("plain", "Plain");
  await work_.create("date-due", "Date due", { due_at: date("2026-11-20") });
  await work_.create("scheduled-only", "Scheduled only", {
    scheduled_at: at("2026-11-21T11:00:00Z", "America/Bogota"),
  });
  await work_.create("closed", "Closed", {
    due_at: at("2026-11-21T10:15:00Z", "America/Bogota"),
  });
  await work_.complete("closed", 1);
  await work_.create("gone", "Gone", {
    due_at: at("2026-11-21T10:20:00Z", "America/Bogota"),
  });
  await work_.delete("gone", 1);
  await elsewhere.create("elsewhere", "Elsewhere", {
    due_at: at("2026-11-21T10:30:00Z", "America/Bogota"),
  });
  // A due time with digits beyond the millisecond is reached one later.
  await work_.create("sub", "Sub millisecond", {
    due_at: at("2026-11-21T12:00:30.000100Z", "America/Bogota"),
  });
  await work_.create("half", "Half second", {
    due_at: at("2026-11-21T12:00:40.5Z", "America/Bogota"),
  });
  await work_.create("exact", "Exact", {
    due_at: at("2026-11-21T12:00:50Z", "America/Bogota"),
  });

  // 2: the first pass wakes both reached snoozed Tasks (in id order), then
  // reminds the open Tasks whose due is reached, including the one just woken
  // with the Version the wake gave it. The moved Task was reminded already.
  time = start;
  result.first = {
    ...pass(store),
    next: iso(nextScheduledWake(store, now)),
  };
  // 3: the same instant again has nothing to do.
  result.again = pass(store);

  // 4: a due Instant is reached at its own millisecond, not before.
  const step = (offset: number) => {
    time = start + offset;
    return pass(store);
  };
  const reached = (before: number, reachedAt: number) => {
    const early = step(before);
    const done = step(reachedAt);
    return { early, at: done, next: iso(nextScheduledWake(store, now)) };
  };
  result.sub = reached(30_000, 30_001);
  result.half = reached(40_499, 40_500);
  result.exact = reached(49_999, 50_000);

  // 5: the snoozed Task wakes at its scheduled millisecond.
  result.sleeper = reached(hour - 1, hour);

  // 6: a due that is edited after its reminder is reminded again at the new
  // Instant; one that is reached late is reminded at the next pass.
  time = start + hour;
  await work_.edit("due", 1, {
    due_at: at("2026-11-21T15:00:00Z", "America/Bogota"),
  });
  result.edited = {
    ...pass(store),
    next: iso(nextScheduledWake(store, now)),
  };
  time = start + 3 * hour;
  result.last = { ...pass(store), next: nextScheduledWake(store, now) };

  result.rows = scheduled(store).map(({ seq: _seq, ...row }) => row);
  const seqs = scheduled(store).map(({ seq }) => seq);
  result.ordered =
    seqs.join() === [...seqs].sort((a, b) => a - b).join() &&
    new Set(seqs).size === seqs.length;
  result.tasks = store.readCut((lease) =>
    lease.all(
      `SELECT id, json_extract(payload, '$.status') AS status, version,
                json_extract(payload, '$.deleted_at') IS NOT NULL AS deleted
           FROM tasks
          WHERE id IN ('both', 'late', 'sleeper', 'dated', 'closed', 'gone')
          ORDER BY id`,
    ),
  ).value;
});

// The witness: a Task Added with a due Instant already past, a pass at the next
// moment, and the next write one position later.
await useStore(join(witnessDirectory, "todo.db"), async (store) => {
  const owner = await initializeOwnerAndProfile(
    store,
    { profile: work, passphrase },
    now,
  );
  if (owner.kind !== "initialized") throw new Error("Expected an Owner");
  const caller = commands(store);
  time = Date.parse("2026-11-22T02:37:10.000Z");
  const doomed = await caller.create("doomed", "Doomed");
  time = Date.parse("2026-11-22T02:37:18.900Z");
  const added = await caller.create("due-today", "Due today", {
    due_at: at("2026-11-20T10:05:00Z", "Pacific/Kiritimati"),
  });
  time = Date.parse("2026-11-22T02:37:19.502Z");
  const woken = pass(store);
  time = Date.parse("2026-11-22T02:37:20.000Z");
  const removed = await caller.delete("doomed", doomed.task.version);
  const [row] = scheduled(store);
  result.witness = {
    woken,
    add: { seq: added.seq, id: added.task.id, version: added.task.version },
    positions: {
      addToReminder: (row?.seq ?? 0) - added.seq,
      reminderToDelete: removed.seq - (row?.seq ?? 0),
    },
    row: row === undefined ? null : (({ seq: _seq, ...rest }) => rest)(row),
    due: added.task.due_at,
  };
});

console.log(JSON.stringify(result));

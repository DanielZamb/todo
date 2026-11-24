import { join } from "node:path";
import {
  createTask,
  Instant,
  ProfileId,
  Task,
  type TaskAppend,
  TaskId,
  TaskTime,
  type TaskWriteResult,
} from "@todo/domain";
import type { SpanSample } from "@todo/profiler";
import {
  append,
  initializeOwnerAndProfile,
  openStore,
  type Store,
} from "@todo/store";
import { Effect, Schema } from "effect";
import type { JobClock } from "../../src/job.ts";
import { reminders } from "../../src/reminders.ts";
import { controlDatabase } from "./authority-provisioning.ts";

const directory = process.argv[2];
if (!directory) throw new Error("Expected a scratch directory");
const database = join(directory, "todo.db");
const profile = ProfileId.make("work");
const passphrase = "one private reminder job passphrase";
const at = (utc: string, time_zone: string) =>
  Schema.decodeUnknownSync(TaskTime)({ kind: "instant", utc, time_zone });

// Time moves only when the fixture moves it, so nothing here sleeps. `slept`
// lists the wait of every sleep the job started, in order.
const start = Date.parse("2026-11-21T12:00:00.000Z");
let time = start;
const slept: number[] = [];
const sleepers: { at: number; wake: () => void }[] = [];
const clock: JobClock = {
  now: () => time,
  sleep: (ms) =>
    Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          slept.push(ms);
          sleepers.push({ at: time + ms, wake: resolve });
        }),
    ),
};
async function advance(ms: number) {
  time += ms;
  for (const sleeper of sleepers.splice(0)) {
    if (sleeper.at <= time) sleeper.wake();
    else sleepers.push(sleeper);
  }
  await new Promise((resolve) => setTimeout(resolve, 150));
}
const instantAt = (offset: number) =>
  new Date(start + offset).toISOString().replace(".000Z", "Z");

const samples: SpanSample[] = [];
const observe = (sample: SpanSample) => samples.push(sample);
const outcomes = () =>
  samples.map(({ stage, outcome, metadata }) => ({ stage, outcome, metadata }));
// How many times the job told the event streams to look again.
let wakes = 0;
let wakeFails = false;
const wake = () => {
  wakes++;
  if (wakeFails) throw new Error("fixture wake failure");
};

function use<A>(body: (store: Store) => Promise<A>) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({ path: database, walByteLimit: 64 * 1024 * 1024 }),
        (store) => Effect.promise(() => body(store)),
      ),
    ),
  );
}

async function add(store: Store, name: string, due: TaskTime) {
  const bound: TaskAppend = (command) =>
    append(store, {
      actor: "owner fixture",
      profile,
      generation: store.readCut(() => null).marker.generation,
      occurredAt: Instant.make(new Date(time).toISOString()),
      command,
    });
  const done: TaskWriteResult = await createTask(
    TaskId.make(name),
    { title: `Task ${name}`, due_at: due },
    bound,
  );
  if (done.kind !== "Committed") throw new Error(JSON.stringify(done));
}

const one = (rows: readonly unknown[], field: string) =>
  (rows[0] as Record<string, unknown> | undefined)?.[field];
// How many ReminderFired rows the Operation log holds.
const reminded = (store: Store) =>
  one(
    store.readCut((lease) =>
      lease.all(
        "SELECT count(*) AS count FROM op_log WHERE json_extract(event, '$.kind') = 'ReminderFired'",
      ),
    ).value,
    "count",
  );
const status = (store: Store, id: string) =>
  one(
    store.readCut((lease) =>
      lease.all(
        "SELECT json_extract(payload, '$.status') AS status FROM tasks WHERE id = ?",
        id,
      ),
    ).value,
    "status",
  );

const result: Record<string, unknown> = {};

// 1: a store with nothing scheduled waits a second, records nothing and does
// not wake the streams.
await use(async (store) => {
  const job = reminders(store, observe, clock, wake);
  result.beforeInit = {
    delay: job.tick(),
    outcomes: outcomes().length,
    wakes,
  };
});
await use(async (store) => {
  const initialized = await initializeOwnerAndProfile(
    store,
    { profile, passphrase },
    () => time,
  );
  if (initialized.kind !== "initialized") throw new Error("Expected an Owner");
});
// A snoozed Task, scheduled 3.5 s from the start (how one reaches a Store:
// from an import, or from data older than this Store).
controlDatabase(database, (sqlite) => {
  const task = Schema.decodeUnknownSync(Task)({
    id: "napper",
    profile_id: profile,
    status: "snoozed",
    title: "Task napper",
    description: null,
    project_id: null,
    tags: [],
    priority: "P3",
    scheduled_at: at(instantAt(3_500), "America/Bogota"),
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
  });
  sqlite
    .prepare("INSERT INTO tasks (id, profile_id, payload) VALUES (?, ?, ?)")
    .run(task.id, task.profile_id, JSON.stringify(task));
});

// 2: the job wakes at the next scheduled or due Instant, never later than a
// second, so a Task added while it sleeps is reminded within a second of its
// due, and the streams are told only by a pass that wrote.
await use(async (store) => {
  await add(store, "soon", at(instantAt(2_500), "America/Bogota"));
  const job = reminders(store, observe, clock, wake);
  const delay = job.tick();
  const fiber = Effect.runFork(job.follow(delay));
  await new Promise((resolve) => setTimeout(resolve, 50));
  const timeline: unknown[] = [];
  const note = () =>
    timeline.push({
      at: time - start,
      sleeps: slept.length,
      wait: slept.at(-1),
      outcomes: outcomes().length,
      wakes,
      reminded: reminded(store),
      napper: status(store, "napper"),
    });
  note();
  await advance(1_000);
  note();
  await advance(1_000);
  note();
  await advance(500);
  note();
  // Added at 2.6 s, while the job sleeps until 3.5 s, to be due at 2.9 s.
  await advance(100);
  await add(store, "mid", at(instantAt(2_900), "America/Bogota"));
  await advance(899);
  note();
  await advance(1);
  note();
  result.firstDelay = delay;
  result.timeline = timeline;
  fiber.interruptUnsafe();
});

// 3: a pass that fails is recorded as failed, writes nothing, does not wake
// the streams and is tried again a second later.
time = start + 5_000;
controlDatabase(database, (sqlite) =>
  sqlite.exec(`
    CREATE TRIGGER deny_reminder BEFORE INSERT ON op_log
    WHEN json_extract(NEW.event, '$.kind') = 'ReminderFired'
    BEGIN SELECT RAISE(ABORT, 'fixture transaction failure'); END;
  `),
);
await use(async (store) => {
  await add(store, "bad", at(instantAt(4_000), "America/Bogota"));
  const job = reminders(store, observe, clock, wake);
  result.failed = {
    delay: job.tick(),
    reminded: reminded(store),
    wakes,
    outcomes: outcomes().slice(-1),
  };
});

// 3b: a fault that does not go away fails every pass, a second apart, and is
// recorded once a minute: at the first pass, at exactly sixty seconds and at a
// hundred and twenty. No failed pass wakes the streams. It has its own
// observer, so the timelines around it are as they were.
const persistent: SpanSample[] = [];
await use(async (store) => {
  const woke = wakes;
  const job = reminders(
    store,
    (sample) => persistent.push(sample),
    clock,
    wake,
  );
  const recordedAt: number[] = [];
  const delays = new Set<number>();
  let seen = 0;
  for (let pass = 0; pass <= 120; pass++) {
    time = start + 5_000 + pass * 1_000;
    delays.add(job.tick());
    if (persistent.length > seen) {
      recordedAt.push(pass);
      seen = persistent.length;
    }
  }
  result.persistent = {
    passes: 121,
    delays: [...delays],
    recordedAt,
    woke: wakes - woke,
    spans: persistent.map(({ stage, outcome, metadata }) => ({
      stage,
      outcome,
      metadata,
    })),
  };
});

// 4: a restarted job reminds what came due while it was down, in one pass. The
// streams' wake fails this time, which changes nothing the job did: the pass is
// still recorded as completed, and the next wait is the same.
controlDatabase(database, (sqlite) =>
  sqlite.exec("DROP TRIGGER deny_reminder;"),
);
time = start + 6_000;
wakeFails = true;
await use(async (store) => {
  const job = reminders(store, observe, clock, wake);
  result.restarted = {
    delay: job.tick(),
    reminded: reminded(store),
    wakes,
    outcomes: outcomes().slice(-1),
  };
});

result.outcomes = outcomes();
console.log(JSON.stringify(result));

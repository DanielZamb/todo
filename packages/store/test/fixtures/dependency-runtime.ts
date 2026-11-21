import { Database } from "bun:sqlite";
import { chmodSync } from "node:fs";
import { Instant, ProfileId, Task, TaskId, Version } from "@todo/domain";
import { decodeSpanSample, type SpanSample } from "@todo/profiler";
import {
  type AppendInput,
  type AppendResult,
  append,
  loadPackagedEngine,
  openStore,
  type StorageObserver,
  type Store,
} from "@todo/store";
import { Effect, Schema } from "effect";
import { initialSchema } from "../../src/migrations/0001.ts";
import { taskProjectionSchema } from "../../src/migrations/0002.ts";

const [scenario, databasePath] = process.argv.slice(2);
if (!databasePath) throw new Error("Expected scratch database path");
const path = databasePath;
const engine = loadPackagedEngine();
const profile = Schema.decodeUnknownSync(ProfileId)("work");
const other = Schema.decodeUnknownSync(ProfileId)("personal");
const taskId = Schema.decodeUnknownSync(TaskId);
const version = Schema.decodeUnknownSync(Version);
const instant = Schema.decodeUnknownSync(Instant);
const createdAt = instant("2026-11-21T09:46:46Z");
const occurredAt = instant("2026-11-21T09:47:14Z");
const a = taskId("A");
const b = taskId("B");
const initial = {
  profile,
  generation: 2,
  occurredAt,
  actor: "dependency caller",
};

function raw<A>(run: (db: Database) => A, guard: 0 | 1 = 1): A {
  const db = new Database(path, { create: true, strict: true });
  try {
    chmodSync(path, 0o600);
    db.exec("PRAGMA foreign_keys = ON");
    if (!("function" in db) || typeof db.function !== "function")
      throw new Error("Missing SQLite function support");
    db.function("domain_write_allowed", () => guard);
    return run(db);
  } finally {
    db.close(true);
  }
}

function seedV1() {
  raw((db) => {
    db.exec(initialSchema);
    db.exec(
      "PRAGMA application_id = 1414480975; PRAGMA user_version = 1; UPDATE store_state SET generation = 2;",
    );
    const insert = db.prepare("INSERT INTO profiles VALUES (?, ?, ?, ?)");
    for (const id of [profile, other]) insert.run(id, id, createdAt, createdAt);
  });
}

function seedTask({
  id,
  profile_id = profile,
  status = "open",
  description = null,
  deleted_at = null,
}: Pick<Task, "id"> &
  Partial<Pick<Task, "status" | "profile_id" | "description" | "deleted_at">>) {
  const task = Schema.decodeUnknownSync(Task)({
    id,
    profile_id,
    title: `Task ${id}`,
    description,
    priority: "P3",
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "manual",
    project_id: null,
    tags: [],
    status,
    occurrence: null,
    created_at: createdAt,
    updated_at: createdAt,
    completed_at: status === "done" ? createdAt : null,
    deleted_at,
    version: 1,
  });
  raw((db) => {
    db.prepare(
      "INSERT INTO tasks (id, profile_id, payload) VALUES (?, ?, ?)",
    ).run(task.id, task.profile_id, JSON.stringify(task));
    const { version: row_version, ...legacy } = task;
    const event = {
      kind: "TaskCreated",
      entity_version: 1,
      occurred_at: createdAt,
      task: { ...legacy, entity_version: 1, row_version },
      series: null,
      project: null,
      tags: [],
    };
    db.prepare(
      "INSERT INTO op_log(actor, profile, entity_version, event, to_version, outcome) VALUES (?, ?, 1, ?, 1, 'committed')",
    ).run("seed caller", task.profile_id, JSON.stringify(event));
  });
}

function useStore<A>(
  run: (store: Store) => A | Promise<A>,
  observe?: StorageObserver,
) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* openStore({
          path,
          walByteLimit: 4 * 1024 * 1024,
          ...(observe ? { observe } : {}),
        });
        return yield* Effect.promise(() => Promise.resolve(run(store)));
      }),
    ),
  );
}

function change(
  kind: "AddDependency" | "RemoveDependency",
  dependent_id: TaskId,
  blocker_id: TaskId,
  expected: number,
) {
  return {
    ...initial,
    command: {
      kind,
      dependent_id,
      blocker_id,
      expectedVersion: version(expected),
    },
  } satisfies AppendInput;
}

const add = (dependent: TaskId, blocker: TaskId, expected = 1) =>
  change("AddDependency", dependent, blocker, expected);
const remove = (dependent: TaskId, blocker: TaskId, expected = 1) =>
  change("RemoveDependency", dependent, blocker, expected);

function read(store: Store, since = 2) {
  return store.readCut((lease) => ({
    tasks: lease.all(
      "SELECT id, version, json_extract(payload, '$.updated_at') AS updated_at FROM tasks ORDER BY id",
    ),
    edges: lease.all(
      "SELECT profile_id, dependent_id, blocker_id FROM task_dependencies ORDER BY profile_id, dependent_id, blocker_id",
    ),
    history: lease.all(
      "SELECT seq, actor, profile, entity_version, event, from_version, to_version, outcome, reason FROM op_log WHERE seq > ? ORDER BY seq",
      since,
    ),
  }));
}

function summarize(result: AppendResult) {
  if (result.kind !== "Failed") return result;
  const { cause, ...failure } = result;
  return {
    ...failure,
    message: cause instanceof Error ? cause.message : String(cause),
  };
}

function create(store: Store, id: TaskId) {
  return append(store, {
    ...initial,
    occurredAt: createdAt,
    command: { kind: "CreateTask", id, title: `Task ${id}` },
  });
}

async function opposing() {
  const spans: SpanSample[] = [];
  const observe = (span: SpanSample) => {
    spans.push(span);
  };
  const wakes: ReturnType<typeof read>[] = [];
  const { versions, results } = await useStore(
    async (store) => {
      await create(store, a);
      await create(store, b);
      const { value: versions } = store.readCut((lease) =>
        Schema.decodeUnknownSync(Schema.Struct({ a: Version, b: Version }))(
          lease.all(
            "SELECT left_task.version AS a, right_task.version AS b FROM tasks left_task CROSS JOIN tasks right_task WHERE left_task.id = ? AND right_task.id = ?",
            a,
            b,
          )[0],
        ),
      );
      spans.length = 0;
      const start = Promise.withResolvers<void>();
      const secondStarted = Promise.withResolvers<void>();
      const first = start.promise.then(() =>
        append(store, { ...add(b, a, versions.b), observe }, async () => {
          wakes.push(read(store));
          await secondStarted.promise;
        }),
      );
      const second = start.promise.then(() => {
        const proposal = append(
          store,
          { ...add(a, b, versions.a), observe },
          () => {
            wakes.push(read(store));
          },
        );
        secondStarted.resolve();
        return proposal;
      });
      start.resolve();
      const results = await Promise.all([first, second]);
      return { versions, results: results.map(summarize) };
    },
    ({ operation, engine: _engine, ...span }) => {
      if (operation === "write") observe(span);
    },
  );
  return {
    engine,
    versions,
    results,
    reopened: await useStore(read),
    wakes,
    graphMeasured: spans.flatMap((span, index) => {
      if (span.stage !== "graph") return [];
      const domain = spans[index + 1];
      return [
        span.start_ms !== undefined &&
          span.duration_ms > 0 &&
          domain?.stage === "domain" &&
          domain.start_ms !== undefined &&
          span.start_ms >= domain.start_ms &&
          span.start_ms + span.duration_ms <=
            domain.start_ms + domain.duration_ms,
      ];
    }),
    spans: spans.map((span) => ({
      ...span,
      decoded: decodeSpanSample(span)._tag === "Some",
    })),
  };
}

async function versions() {
  const wakes: (number | null)[] = [];
  const result = await useStore(async (store) => {
    await create(store, a);
    await create(store, b);
    const wake = () => {
      wakes.push(read(store).marker.seq);
    };
    const added = await append(store, add(b, a), wake);
    const unchanged = await append(store, add(b, a), wake);
    const afterUnchanged = read(store);
    const stale = await append(store, { ...add(b, a), generation: 1 }, wake);
    const conflict = await append(store, remove(b, a), wake);
    const removed = await append(store, remove(b, a, 2), wake);
    const unchangedRemove = await append(store, remove(b, a, 2), wake);
    const afterRemove = read(store);
    return {
      added,
      unchanged,
      afterUnchanged,
      stale,
      conflict,
      removed,
      unchangedRemove,
      afterRemove,
    };
  });
  return { ...result, wakes, reopened: await useStore(read) };
}

async function staleOpposing() {
  const wakes: number[] = [];
  const result = await useStore(async (store) => {
    await create(store, a);
    await create(store, b);
    await append(store, {
      ...initial,
      command: {
        kind: "EditTask",
        id: a,
        expectedVersion: version(1),
        changes: { title: "Updated A" },
      },
    });
    const wake = () => {
      wakes.push(read(store).marker.seq);
    };
    await append(store, add(b, a), wake);
    return append(store, add(a, b), wake);
  });
  return { result, wakes, reopened: await useStore((store) => read(store, 3)) };
}

async function scope() {
  await useStore(async (store) => {
    await create(store, a);
    await create(store, b);
  });
  seedTask({ id: taskId("foreign"), profile_id: other });
  seedTask({ id: taskId("deleted"), deleted_at: createdAt });
  return useStore(async (store) => {
    let wakes = 0;
    const wake = () => {
      wakes++;
    };
    const request = remove(b, a);
    const invalid: unknown = {
      ...request,
      generation: 1,
      command: { ...request.command, expectedVersion: 0 },
    };
    const excess: unknown = {
      ...request,
      command: { ...request.command, approvedGraph: "x".repeat(32_768) },
    };
    const results = [
      await Reflect.apply(append, undefined, [store, invalid, wake]),
      await Reflect.apply(append, undefined, [store, excess, wake]),
      await append(
        store,
        { ...request, profile: Schema.decodeUnknownSync(ProfileId)("absent") },
        wake,
      ),
      await append(store, remove(b, taskId("foreign"), 2), wake),
      await append(store, remove(b, taskId("deleted"), 2), wake),
      await append(store, remove(taskId("missing"), a, 2), wake),
    ];
    return { results, wakes, cut: read(store, 4) };
  });
}

async function warnings() {
  return useStore(async (store) => {
    await create(store, b);
    const blockers = Array.from({ length: 14 }, (_, index) =>
      taskId(`blocker-${String(index + 1).padStart(2, "0")}`),
    );
    for (const blocker of blockers) await create(store, blocker);
    const one = taskId("blocker-01");
    const two = taskId("blocker-02");
    await append(store, add(two, one));
    await append(store, add(b, two));
    const redundant = await append(store, add(b, one, 2));
    const reports: AppendResult[] = [];
    for (const [index, blocker] of blockers.slice(2).entries()) {
      reports.push(await append(store, add(b, blocker, index + 3)));
    }
    const { marker, value } = read(store, 29);
    return { redundant, reports, marker, ...value };
  });
}

async function blocked(large: boolean) {
  await useStore(() => undefined);
  seedTask({ id: a, description: large ? "x".repeat(33_500) : null });
  seedTask({ id: b, status: "done" });
  let wakes = 0;
  const result = await useStore((store) =>
    append(store, add(b, a), () => {
      wakes++;
    }),
  );
  return { result, wakes, reopened: await useStore(read) };
}

async function failure(kind: string) {
  await useStore(async (store) => {
    await create(store, a);
    await create(store, b);
    if (kind !== "add-commit-failure" && kind !== "add-zero-rows")
      await append(store, add(b, a));
  });
  raw((db) => {
    const event =
      kind === "refusal-commit-failure"
        ? "AFTER INSERT ON op_log WHEN NEW.outcome = 'rejected'"
        : "AFTER INSERT ON task_dependencies";
    if (kind.endsWith("zero-rows")) {
      const action = kind === "add-zero-rows" ? "INSERT" : "DELETE";
      db.exec(`
        CREATE TRIGGER proof_ignore BEFORE ${action} ON task_dependencies
        BEGIN SELECT RAISE(IGNORE); END;
      `);
    } else {
      db.exec(`
        CREATE TABLE proof_parent (id INTEGER PRIMARY KEY);
        CREATE TABLE proof_child (id INTEGER REFERENCES proof_parent(id) DEFERRABLE INITIALLY DEFERRED);
        CREATE TRIGGER proof_abort ${event}
        BEGIN INSERT INTO proof_child VALUES (123); END;
      `);
    }
  });
  let wakes = 0;
  const result = await useStore((store) => {
    const intent =
      kind === "refusal-commit-failure"
        ? add(a, b)
        : kind === "remove-zero-rows"
          ? remove(b, a, 2)
          : add(b, a);
    return append(store, intent, () => {
      wakes++;
    });
  });
  return { result: summarize(result), wakes, reopened: await useStore(read) };
}

async function guards() {
  await useStore(async (store) => {
    await create(store, a);
    await create(store, b);
    await append(store, add(b, a));
  });
  seedTask({ id: taskId("foreign"), profile_id: other });
  function run(sql: string, guard: 0 | 1) {
    try {
      raw((db) => db.exec(sql), guard);
      return "succeeded";
    } catch (cause) {
      return cause instanceof Error ? cause.message : String(cause);
    }
  }
  return {
    insert: run("INSERT INTO task_dependencies VALUES ('work', 'A', 'B')", 0),
    update: run(
      "UPDATE task_dependencies SET blocker_id = 'B', dependent_id = 'A'",
      0,
    ),
    delete: run("DELETE FROM task_dependencies", 0),
    dependent: run(
      "INSERT INTO task_dependencies VALUES ('work', 'foreign', 'A')",
      1,
    ),
    blocker: run(
      "INSERT INTO task_dependencies VALUES ('work', 'A', 'foreign')",
      1,
    ),
    self: run("INSERT INTO task_dependencies VALUES ('work', 'A', 'A')", 1),
    remaining: (await useStore(read)).value.edges,
  };
}

async function migration() {
  raw((db) => {
    db.exec(taskProjectionSchema);
    db.exec("PRAGMA user_version = 2");
  });
  seedTask({ id: a });
  seedTask({ id: b });
  const initialHistory = await useStore((store) => read(store, 0));
  const result = await useStore((store) => append(store, add(b, a)));
  const reopened = await useStore((store) => read(store, 0));
  const schema = raw((db) => ({
    identity: db.query("PRAGMA application_id").get(),
    version: db.query("PRAGMA user_version").get(),
    profiles: db.query("SELECT id FROM profiles ORDER BY id").all(),
    mode: db.query("PRAGMA journal_mode").get(),
    indexes: db
      .query(
        "SELECT name, \"unique\" FROM pragma_index_list('task_dependencies') ORDER BY name",
      )
      .all(),
  }));
  return { initialHistory, result, reopened, schema };
}

async function main() {
  seedV1();
  switch (scenario) {
    case "opposing":
      return opposing();
    case "versions":
      return versions();
    case "stale-opposing":
      return staleOpposing();
    case "scope":
      return scope();
    case "warnings":
      return warnings();
    case "blocked":
      return blocked(false);
    case "large-witness":
      return blocked(true);
    case "add-commit-failure":
    case "refusal-commit-failure":
    case "add-zero-rows":
    case "remove-zero-rows":
      return failure(scenario);
    case "guards":
      return guards();
    case "migration":
      return migration();
    default:
      throw new Error("Unknown Dependency runtime case");
  }
}

console.log(JSON.stringify(await main()));

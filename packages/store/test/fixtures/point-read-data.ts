import { Database } from "bun:sqlite";
import { chmodSync } from "node:fs";
import {
  Instant,
  ProfileId,
  Task,
  TaskId,
  taskHistory,
  Version,
} from "@todo/domain";
import type { OpLogEntry } from "@todo/domain/history";
import {
  append,
  openStore,
  readTaskHistory,
  type StorageObserver,
  type Store,
} from "@todo/store";
import { Effect, Schema } from "effect";
import { initialSchema } from "../../src/migrations/0001.ts";
import { taskProjectionSchema } from "../../src/migrations/0002.ts";
import { dependencyProjectionSchema } from "../../src/migrations/0003.ts";
import { taskMetadataSchema } from "../../src/migrations/0004.ts";

export const work = ProfileId.make("work");
export const home = ProfileId.make("home");
export const instant = Schema.decodeUnknownSync(Instant)(
  "2026-11-21T11:23:14Z",
);
export const taskId = TaskId.make;
export const path = process.argv[3] ?? "";
const version = Version.make(1);
export const eventTime = { entity_version: 1, occurred_at: instant } as const;

export function raw<A>(
  run: (db: Database) => A,
  guard = true,
  purgeGuard = false,
) {
  const db = new Database(path, { strict: true });
  try {
    chmodSync(path, 0o600);
    if (!("function" in db) || typeof db.function !== "function")
      throw new Error("SQLite domain write guard is unavailable");
    db.function("domain_write_allowed", () => Number(guard));
    db.function("purge_history_allowed", () => Number(purgeGuard));
    db.exec("PRAGMA foreign_keys = ON");
    return run(db);
  } finally {
    db.close(true);
  }
}

export function createV4() {
  raw((db) => {
    db.exec(initialSchema);
    db.exec(taskProjectionSchema);
    db.exec(dependencyProjectionSchema);
    db.exec(taskMetadataSchema);
    db.exec("PRAGMA application_id = 1414480975; PRAGMA user_version = 4");
    for (const profile of [work, home]) {
      db.query("INSERT INTO profiles VALUES (?, ?, ?, ?)").run(
        profile,
        profile,
        instant,
        instant,
      );
    }
  });
}

export function useStore<A>(
  run: (store: Store) => A | Promise<A>,
  observe?: StorageObserver,
  walByteLimit = 4 * 1024 * 1024,
) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* openStore({
          path,
          walByteLimit,
          ...(observe ? { observe } : {}),
        });
        return yield* Effect.promise(() => Promise.resolve(run(store)));
      }),
    ),
  );
}

export function sampleTask(id: string, fields: Partial<Task> = {}) {
  return Task.make({
    id: taskId(id),
    profile_id: work,
    title: `Title ${id}`,
    description: null,
    project_id: null,
    priority: "P3",
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "manual",
    tags: [],
    version,
    status: "open",
    occurrence: null,
    created_at: instant,
    updated_at: instant,
    completed_at: null,
    deleted_at: null,
    ...fields,
  });
}

export function historical({ version: row_version, ...task }: Task) {
  return { ...task, entity_version: 1, row_version } as const;
}

export function seedTask(db: Database, task: Task) {
  db.query("INSERT INTO tasks(id, profile_id, payload) VALUES (?, ?, ?)").run(
    task.id,
    task.profile_id,
    JSON.stringify(task),
  );
}

export const edge = (dependent: string, blocker: string) => ({
  profile_id: work,
  dependent_id: taskId(dependent),
  blocker_id: taskId(blocker),
});

export const noEdges = { added: [], removed: [], versions: [] };

export const emptyReplay = {
  dependencies: noEdges,
  tasks: [],
  series: [],
  projects: [],
  tags: [],
  versions: [],
  series_versions: [],
};

export type Event = OpLogEntry["event"];
export function created(task: Task) {
  return {
    ...eventTime,
    kind: "TaskCreated",
    task: historical(task),
    project: null,
    tags: [],
    series: null,
  } as const;
}

export function rejection(received: unknown) {
  return {
    ...eventTime,
    kind: "TaskAttemptRejected",
    attempted_kind: "DependencyAdded",
    task_id: null,
    violations: [{ field: "event", code: "conflict", received }],
  } as const;
}

export function insertEvent<
  Facts extends { readonly kind: string; readonly entity_version: number },
>(
  db: Database,
  event: Facts,
  profile: ProfileId | null = work,
  outcome: "committed" | "rejected" = "committed",
) {
  const result = db
    .prepare(
      "INSERT INTO op_log(actor, profile, entity_version, event, from_version, to_version, outcome, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      "point-read fixture",
      profile,
      event.entity_version,
      JSON.stringify(event),
      null,
      null,
      outcome,
      outcome === "rejected" ? "conflict" : null,
    );
  return Number(result.lastInsertRowid);
}

export function getHistory(
  store: Store,
  ids: readonly string[],
  profile = work,
) {
  return store.readCut((lease) =>
    Object.fromEntries(
      ids.map((id) => [
        id,
        taskHistory(taskId(id), (target) =>
          readTaskHistory(lease, profile, target),
        ),
      ]),
    ),
  );
}

export function addEdgeWithStaleVersion(store: Store) {
  return append(store, {
    actor: "attempted Dependency",
    profile: work,
    generation: 1,
    occurredAt: instant,
    command: {
      dependent_id: taskId("A"),
      blocker_id: taskId("B"),
      kind: "AddDependency",
      expectedVersion: Version.make(2),
    },
  });
}

export const keys = (db: Database) =>
  db
    .query(
      "SELECT profile, task_id, seq FROM task_history ORDER BY profile, task_id, seq",
    )
    .all();

export function failure(body: () => unknown) {
  try {
    body();
    throw new Error("Expected operation to fail");
  } catch (error) {
    return String(error);
  }
}

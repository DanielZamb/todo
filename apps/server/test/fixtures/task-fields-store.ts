import { Database } from "bun:sqlite";
import {
  CreateConflict,
  DependencyRejected,
  InvalidTaskInput,
  OperationPosition,
  OpLogEntry,
  TaskConflict,
  TaskWrite,
  ViewClock,
} from "@todo/contract";
import {
  createTask,
  DependencyEdge,
  deleteTask,
  editTask,
  Instant,
  Profile,
  ProfileId,
  Task,
  type TaskAppend,
  TaskId,
  type TaskWriteResult,
  transitionTask,
} from "@todo/domain";
import { decodeSpanSample } from "@todo/profiler";
import {
  type AppendObserver,
  append,
  loadPackagedEngine,
  openStore,
  readProjects,
  readTags,
  type Store,
} from "@todo/store";
import { deriveProfile } from "@todo/sync";
import { Effect, Schema } from "effect";

const [scenario, file] = process.argv.slice(2);
if (!file) throw new Error("Expected scratch database path");
export const path = file;
export const runName = scenario;
export const engine = loadPackagedEngine();
const time = Schema.decodeUnknownSync(Instant)("2026-11-21T10:45:40Z");
const profileId = Schema.decodeUnknownSync(ProfileId);
const id = Schema.decodeUnknownSync(TaskId);
export const work = profileId("work");
export const personal = profileId("personal");
const strict = { onExcessProperty: "error" } as const;

const taskRow = Schema.decodeUnknownSync(
  Schema.Struct({ payload: Schema.fromJsonString(Task) }),
);
const rowEvent = Schema.decodeUnknownSync(
  Schema.Struct({
    entity_version: Schema.Number,
    event: Schema.fromJsonString(Schema.Unknown),
  }),
);
const historyEntry = Schema.decodeUnknownSync(OpLogEntry, strict);
const parseEdge = Schema.decodeUnknownSync(DependencyEdge);
const clock = Schema.decodeUnknownSync(ViewClock)({
  now: time,
  day: "2026-11-21",
  time_zone: "America/Bogota",
});
export const wakes: number[] = [];
export const graphSpans: { outcome: string; decoded: boolean }[] = [];
const observe: AppendObserver = (sample) => {
  if (sample.stage === "graph")
    graphSpans.push({
      outcome: sample.outcome,
      decoded: decodeSpanSample(sample)._tag === "Some",
    });
};

export function read(store: Store, profile = work) {
  return store.readCut((lease) => {
    const tasks = lease
      .all(
        "SELECT payload FROM tasks WHERE profile_id = ? ORDER BY id",
        profile,
      )
      .map((row) => taskRow(row).payload);
    const dependencies = lease
      .all(
        "SELECT * FROM task_dependencies WHERE profile_id = ? ORDER BY dependent_id, blocker_id",
        profile,
      )
      .map((row) => parseEdge(row));
    const projects = readProjects(lease, profile);
    const tags = readTags(lease, profile);
    const [profileRow] = lease.all(
      "SELECT * FROM profiles WHERE id = ?",
      profile,
    );
    const history = lease
      .all("SELECT * FROM op_log WHERE profile = ? ORDER BY seq", profile)
      .map((raw) => {
        const { entity_version, event } = rowEvent(raw);
        const row = Schema.decodeUnknownSync(
          Schema.Struct(OpLogEntry.members[0].fields).mapFields((fields) => ({
            seq: fields.seq,
            actor: fields.actor,
            profile: fields.profile,
            from_version: fields.from_version,
            to_version: fields.to_version,
            outcome: Schema.String,
            reason: Schema.NullOr(Schema.String),
          })),
        )(raw);
        return { entity_version, ...historyEntry({ ...row, event }) };
      });
    return {
      tasks,
      projects,
      tags,
      dependencies,
      history,
      view: deriveProfile({
        profile: Schema.decodeUnknownSync(Profile)(profileRow),
        tasks,
        projects,
        tags,
        dependencies,
        series: [],
        view_clock: clock,
      }),
    };
  });
}

export function useStore<A>(run: (store: Store) => A | Promise<A>) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* openStore({ path, walByteLimit: 4 * 1024 * 1024 });
        return yield* Effect.promise(() => Promise.resolve(run(store)));
      }),
    ),
  );
}

export function raw<A>(run: (db: Database) => A, allowWrite = true) {
  const db = new Database(path, { strict: true });
  try {
    if (!("function" in db) || typeof db.function !== "function")
      throw new Error("Missing SQLite function support");
    db.function("domain_write_allowed", () => (allowWrite ? 1 : 0));
    db.exec("PRAGMA foreign_keys = ON");
    return run(db);
  } finally {
    db.close(true);
  }
}

export async function initialize() {
  await useStore(() => undefined);
  raw((db) => {
    const insert = db.prepare("INSERT INTO profiles VALUES (?, ?, ?, ?)");
    for (const profile of [work, personal])
      insert.run(profile, profile, time, time);
  });
}

export function caller(store: Store, profile = work) {
  const appendToStore: TaskAppend = (command) =>
    append(
      store,
      {
        command,
        occurredAt: time,
        profile,
        actor: "fixture",
        generation: 1,
        includeOperationPosition: true,
        observe,
      },
      () => {
        wakes.push(store.readCut(() => null).marker.seq);
      },
    );
  return {
    create: (
      task: string,
      input: Parameters<typeof createTask>[1] = { title: task },
    ) => createTask(id(task), input, appendToStore),
    edit: (task: string, input: Parameters<typeof editTask>[1]) =>
      editTask(id(task), input, appendToStore),
    transition: (task: string, input: Parameters<typeof transitionTask>[1]) =>
      transitionTask(id(task), input, appendToStore),
    delete: (task: string, input: Parameters<typeof deleteTask>[1]) =>
      deleteTask(id(task), input, appendToStore),
  };
}

export function committed(result: TaskWriteResult) {
  if (result.kind !== "Committed") throw new Error(JSON.stringify(result));
  return result.task;
}

export function reply(result: TaskWriteResult) {
  if (result.kind === "Committed" || result.kind === "Preview") {
    const positioned =
      "position" in result ? result : { ...result, position: undefined };
    const { kind: _kind, seq: _seq, task, position, ...report } = positioned;
    const { wake: _wake, ...details } =
      "wake" in report ? report : { ...report, wake: undefined };
    return Schema.decodeUnknownSync(
      TaskWrite,
      strict,
    )({
      ...task,
      ...details,
      ...(result.kind === "Committed"
        ? {
            operation_position:
              Schema.decodeUnknownSync(OperationPosition)(position),
          }
        : {}),
    });
  }
  if (result.kind === "Conflict")
    return Schema.decodeUnknownSync(
      result.latest === null ? CreateConflict : TaskConflict,
      strict,
    )({
      _tag: "Conflict",
      latest: result.latest,
      exit_code: 4,
      exit_meaning: "Conflict",
    });
  if (result.kind === "Refused")
    return result.dependency_error
      ? Schema.decodeUnknownSync(
          DependencyRejected,
          strict,
        )(result.dependency_error)
      : Schema.decodeUnknownSync(
          InvalidTaskInput,
          strict,
        )({
          _tag: "InvalidTask",
          message: result.message ?? result.reason,
          exit_code: 2,
          exit_meaning: "validation or usage",
        });
  return {
    kind: result.kind,
    stage: result.stage,
    cause: String(result.cause),
  };
}

import type {
  DependencyRefusal,
  Instant,
  Task,
  TaskId,
  Version,
} from "@todo/domain";
import type { Json } from "effect/Schema";

function storedTask({ version, ...task }: Task) {
  return { ...task, entity_version: 1, row_version: version } as const;
}

type StoredTask = ReturnType<typeof storedTask>;
type EventTime = { readonly entity_version: 1; readonly occurred_at: Instant };

export type DependencyEvent = EventTime & {
  readonly kind: "DependencyAdded" | "DependencyRemoved";
  readonly dependent_id: TaskId;
  readonly blocker_id: TaskId;
  readonly from_version: Version;
  readonly to_version: Version;
};

export type TaskEvent = EventTime &
  (
    | {
        readonly kind: "TaskCreated";
        readonly task: StoredTask;
        readonly series: null;
        readonly project: null;
        readonly tags: readonly [];
      }
    | {
        readonly kind: "TaskEdited";
        readonly before: StoredTask;
        readonly after: StoredTask;
        readonly series_before: null;
        readonly series_after: null;
        readonly project_before: null;
        readonly project_after: null;
        readonly tags_before: readonly [];
        readonly tags_after: readonly [];
      }
    | DependencyEvent
  );

export type TaskRefusalReason =
  | "conflict"
  | "profile_mismatch"
  | "stale_generation"
  | "validation"
  | DependencyRefusal["code"];

export type DependencyError = DependencyRefusal & {
  readonly generated_at: Instant;
};

function storedDependencyError(error: DependencyError) {
  if (error.code !== "blocked") return error;
  return {
    ...error,
    details: {
      ...error.details,
      blockers: error.details.blockers.map(storedTask),
    },
  };
}

export function storedWitness(error: DependencyError, received: Json) {
  const witness = storedDependencyError(error);
  const total = JSON.stringify(witness).length;
  return total + JSON.stringify(received).length <= 32_768
    ? ({ witness, total, truncated: false } as const)
    : ({ witness: null, total, truncated: true } as const);
}

export type TaskAttemptRejected = EventTime & {
  readonly kind: "TaskAttemptRejected";
  readonly attempted_kind: TaskEvent["kind"];
  readonly task_id: TaskId | null;
  readonly details?: ReturnType<typeof storedWitness>;
  readonly violations: readonly [
    {
      readonly field: "event";
      readonly received: Json;
      readonly code: TaskRefusalReason;
    },
  ];
};

export function taskCreated(task: Task): TaskEvent {
  return {
    kind: "TaskCreated",
    entity_version: 1,
    occurred_at: task.created_at,
    task: storedTask(task),
    series: null,
    project: null,
    tags: [],
  };
}

export function taskEdited(before: Task, after: Task): TaskEvent {
  return {
    kind: "TaskEdited",
    entity_version: 1,
    occurred_at: after.updated_at,
    before: storedTask(before),
    after: storedTask(after),
    series_before: null,
    series_after: null,
    project_before: null,
    project_after: null,
    tags_before: [],
    tags_after: [],
  };
}

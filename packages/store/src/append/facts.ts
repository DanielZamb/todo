import type { Instant, Task, TaskId } from "@todo/domain";
import type { Json } from "effect/Schema";

function storedTask({ version, ...task }: Task) {
  return { ...task, entity_version: 1, row_version: version } as const;
}

type StoredTask = ReturnType<typeof storedTask>;
type EventTime = { readonly entity_version: 1; readonly occurred_at: Instant };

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
  );

export type TaskRefusalReason =
  | "conflict"
  | "profile_mismatch"
  | "stale_generation"
  | "validation";

export type TaskAttemptRejected = EventTime & {
  readonly kind: "TaskAttemptRejected";
  readonly attempted_kind: TaskEvent["kind"];
  readonly task_id: TaskId | null;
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

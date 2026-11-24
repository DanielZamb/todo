import type {
  DeleteReport,
  DependencyEdge,
  DependencyRefusal,
  EditTaskCommand,
  Instant,
  Occurrence,
  OccurrenceId,
  ProfileId,
  Series,
  Task,
  TaskId,
  TaskInputRefusal,
  TaskMutationWitness,
  Version,
} from "@todo/domain";
import type { Json } from "effect/Schema";
import type { TaskDefinitions } from "../projection/task-definitions.ts";

export function storedTask({ version, ...task }: Task) {
  return { ...task, entity_version: 1, row_version: version } as const;
}

type StoredTask = ReturnType<typeof storedTask>;
type StoredOccurrence = Omit<Occurrence, "version"> &
  Pick<StoredTask, "entity_version" | "row_version">;
type EventTime = { readonly entity_version: 1; readonly occurred_at: Instant };

export type DependencyEvent = EventTime & {
  readonly kind: "DependencyAdded" | "DependencyRemoved";
  readonly dependent_id: TaskId;
  readonly blocker_id: TaskId;
  readonly from_version: Version;
  readonly to_version: Version;
};

type BeforeAfter = {
  readonly before: StoredTask;
  readonly after: StoredTask;
};

export const transitionEvents = {
  complete: "TaskCompleted",
  cancel: "TaskCancelled",
  reopen: "TaskReopened",
} as const;

export type TransitionEvent = EventTime &
  BeforeAfter &
  (
    | {
        readonly kind: "TaskCompleted" | "TaskCancelled";
        readonly next_occurrences: readonly StoredOccurrence[];
      }
    | { readonly kind: "TaskReopened" }
  );

type DeleteEvent = Omit<EventTime, "entity_version"> &
  BeforeAfter & { readonly kind: "TaskDeleted" } & (
    | { readonly entity_version: 1 }
    | {
        readonly entity_version: 2;
        readonly dependencies: {
          readonly added: readonly [];
          readonly removed: DeleteReport["removed_dependencies"];
          readonly versions: DeleteReport["affected_versions"];
        };
      }
  );

export type TaskEditedEvent = EventTime & {
  readonly kind: "TaskEdited";
  readonly before: StoredTask;
  readonly after: StoredTask;
  readonly series_before: Series | null;
  readonly series_after: Series | null;
  readonly project_before: TaskDefinitions["project"];
  readonly project_after: TaskDefinitions["project"];
  readonly tags_before: TaskDefinitions["tags"];
  readonly tags_after: TaskDefinitions["tags"];
};

export type TaskEvent =
  | TransitionEvent
  | DeleteEvent
  | TaskCreated
  | AttachmentEvent
  | TaskEditedEvent
  | (EventTime & DependencyEvent);

export type TaskCreated = Omit<EventTime, "entity_version"> &
  TaskDefinitions & {
    readonly kind: "TaskCreated";
    readonly task: StoredTask;
    readonly series: Series | null;
  } & (
    | { readonly entity_version: 1 }
    | {
        readonly entity_version: 2;
        readonly dependencies: {
          readonly added: readonly DependencyEdge[];
          readonly removed: readonly [];
          readonly versions: readonly [];
        };
      }
  );

export type TaskRefusalReason =
  | "conflict"
  | "attachment_not_found"
  | "not_found"
  | TaskInputRefusal
  | DependencyError["code"];

export type DependencyError =
  | TaskMutationWitness
  | (DependencyRefusal & {
      readonly generated_at: Instant;
    });

function storedDependencyError(error: DependencyError) {
  switch (error.code) {
    case "blocked":
      return {
        ...error,
        details: {
          ...error.details,
          blockers: error.details.blockers.map(storedTask),
        },
      };
    case "blocks_done_task":
      return {
        ...error,
        details: {
          ...error.details,
          done_dependents: error.details.done_dependents.map(storedTask),
        },
      };
    default:
      return error;
  }
}

export function storedWitness(error: DependencyError, received: Json) {
  const witness = storedDependencyError(error);
  const total = JSON.stringify(witness).length;
  return total + JSON.stringify(received).length <= 32_768
    ? ({ witness, total, truncated: false } as const)
    : ({ witness: null, total, truncated: true } as const);
}

export type StaleEditAttempt = {
  readonly kind: "TaskEdited";
  readonly task_id: TaskId;
  readonly from_version: Version;
  readonly occurred_at: Instant;
  readonly changes: EditTaskCommand["changes"];
};

type MissingTaskAttempt = {
  readonly kind:
    | "TaskEdited"
    | "TaskDeleted"
    | (typeof transitionEvents)[keyof typeof transitionEvents];
  readonly task_id: TaskId;
  readonly occurred_at: Instant;
};

export type DeleteAttempt = {
  readonly kind: "TaskDeleted";
  readonly occurred_at: Instant;
  readonly task_id: TaskId;
  readonly from_version: Version;
};

export type StaleDeleteAttempt = DeleteAttempt & {
  readonly changes: Readonly<Record<string, never>>;
};

export type ReopenAttempt = {
  readonly kind: "TaskReopened";
  readonly occurred_at: Instant;
  readonly task_id: TaskId;
  readonly from_version: Version;
  readonly changes: Readonly<Record<string, never>>;
};

export type FinishAttempt = {
  readonly actor: string;
  readonly profile: ProfileId;
  readonly task_id: TaskId;
  readonly from_version: Version;
  readonly action: "complete" | "cancel";
  readonly occurred_at: Instant;
  readonly next_task_id: TaskId;
  readonly next_occurrence_id: OccurrenceId;
  readonly kind: "TaskCompleted" | "TaskCancelled";
};

export type CreateAttempt = {
  readonly kind: "TaskCreated";
  readonly occurred_at: Instant;
  readonly input: unknown;
};

export type DependencyAttempt = {
  readonly kind: DependencyEvent["kind"];
  readonly occurred_at: Instant;
  readonly dependent_id: TaskId;
  readonly blocker_id: TaskId;
  readonly from_version: Version;
};

export type DependencyProposedAttempt = DependencyAttempt & {
  readonly entity_version: 1;
  readonly to_version: number;
};

export type TaskRefusalFact =
  | StaleEditAttempt
  | MissingTaskAttempt
  | DeleteAttempt
  | StaleDeleteAttempt
  | ReopenAttempt
  | FinishAttempt
  | TransitionEvent
  | TaskEditedEvent
  | TaskCreated
  | CreateAttempt
  | DependencyAttempt
  | DependencyProposedAttempt;

export function taskAttempt<K extends MissingTaskAttempt["kind"]>(
  kind: K,
  taskId: TaskId,
  occurredAt: Instant,
) {
  return { kind, task_id: taskId, occurred_at: occurredAt };
}

export function missingTaskRefusal(
  kind: MissingTaskAttempt["kind"],
  taskId: TaskId,
  occurredAt: Instant,
) {
  return {
    kind: "refused",
    reason: "profile_mismatch",
    received: taskAttempt(kind, taskId, occurredAt),
  } as const;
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

type AttachmentEvent = EventTime &
  BeforeAfter & { readonly kind: "AttachmentAdded" | "AttachmentRemoved" };

export function attachmentChanged(
  kind: AttachmentEvent["kind"],
  before: Task,
  after: Task,
): AttachmentEvent {
  return {
    kind,
    entity_version: 1,
    occurred_at: after.updated_at,
    before: storedTask(before),
    after: storedTask(after),
  };
}

export function taskCreated(
  task: Task,
  definitions: TaskDefinitions,
  edges: readonly DependencyEdge[],
  series: Series | null = null,
): TaskCreated {
  const facts = {
    kind: "TaskCreated",
    occurred_at: task.created_at,
    task: storedTask(task),
    series,
    ...definitions,
  } as const;
  return edges.length === 0
    ? { ...facts, entity_version: 1 }
    : {
        ...facts,
        entity_version: 2,
        dependencies: { added: edges, removed: [], versions: [] },
      };
}

export function taskEdited(
  before: Task,
  after: Task,
  previous: TaskDefinitions,
  next: TaskDefinitions,
  seriesBefore: Series | null = null,
  seriesAfter: Series | null = null,
): TaskEditedEvent {
  return {
    kind: "TaskEdited",
    entity_version: 1,
    occurred_at: after.updated_at,
    before: storedTask(before),
    after: storedTask(after),
    series_before: seriesBefore,
    series_after: seriesAfter,
    project_before: previous.project,
    project_after: next.project,
    tags_before: previous.tags,
    tags_after: next.tags,
  };
}

export function taskTransitioned(
  kind: TransitionEvent["kind"],
  before: Task,
  after: Task,
  successors: readonly Occurrence[] = [],
): TransitionEvent {
  const snapshots = {
    entity_version: 1,
    occurred_at: after.updated_at,
    before: storedTask(before),
    after: storedTask(after),
  } as const;
  return kind === "TaskReopened"
    ? { ...snapshots, kind }
    : {
        ...snapshots,
        kind,
        next_occurrences: successors.map((task) => ({
          ...storedTask(task),
          occurrence: task.occurrence,
        })),
      };
}

export function taskDeleted(
  before: Task,
  after: Task,
  report: DeleteReport,
): DeleteEvent {
  const snapshots = {
    kind: "TaskDeleted",
    occurred_at: after.updated_at,
    before: storedTask(before),
    after: storedTask(after),
  } as const;
  return report.removed_dependencies.length === 0
    ? { ...snapshots, entity_version: 1 }
    : {
        ...snapshots,
        entity_version: 2,
        dependencies: {
          added: [],
          removed: report.removed_dependencies,
          versions: report.affected_versions,
        },
      };
}

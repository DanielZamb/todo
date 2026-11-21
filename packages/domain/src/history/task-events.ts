import { Schema } from "effect";
import { ProfileId, SeriesId, TaskId, Version } from "../entities/ids.ts";
import { Project } from "../entities/project.ts";
import { Tag } from "../entities/tag.ts";
import { TaskDetails } from "../entities/task.ts";
import { Instant, TaskTime } from "../entities/time.ts";
import { DependencyChanges } from "./dependencies.ts";
import { Sequence } from "./sequence.ts";
import {
  HistoricalOccurrence as Occurrence,
  HistoricalTask as Task,
} from "./task-snapshot.ts";

const Recurrence = Schema.Struct({
  dtstart: TaskTime,
  rrule: Schema.NonEmptyString,
  exdate: Schema.Array(TaskTime),
});
export const Series = Schema.Struct({
  id: SeriesId,
  profile_id: ProfileId,
  entity_version: Schema.Literal(1),
  row_version: Version,
  recurrence: Recurrence,
  task: TaskDetails,
  created_at: Instant,
  updated_at: Instant,
  deleted_at: Schema.NullOr(Instant),
});
export type Series = typeof Series.Type;

export const eventFields = {
  entity_version: Schema.Literal(1),
  occurred_at: Instant,
};

const TaskCreatedV1 = Schema.Struct({
  dependencies: Schema.optionalKey(Schema.Never),
  ...eventFields,
  kind: Schema.Literal("TaskCreated"),
  copied_from: Schema.optionalKey(
    Schema.Struct({
      profile_id: ProfileId,
      profile_name: Schema.String,
      source_task_id: TaskId,
    }),
  ),
  task: Task,
  series: Schema.NullOr(Series),
  project: Schema.NullOr(Project),
  tags: Schema.Array(Tag),
});
export const TaskCreated = Schema.Union([
  TaskCreatedV1,
  Schema.Struct({
    ...TaskCreatedV1.fields,
    entity_version: Schema.Literal(2),
    dependencies: DependencyChanges,
  }),
]);
export type TaskCreated = typeof TaskCreated.Type;

export const TaskEdited = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("TaskEdited"),
  before: Task,
  after: Task,
  series_before: Schema.NullOr(Series),
  series_after: Schema.NullOr(Series),
  project_before: Schema.NullOr(Project),
  project_after: Schema.NullOr(Project),
  tags_before: Schema.Array(Tag),
  tags_after: Schema.Array(Tag),
});
export type TaskEdited = typeof TaskEdited.Type;

export const TaskCompleted = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("TaskCompleted"),
  before: Task,
  after: Task,
  next_occurrences: Schema.Array(Occurrence),
});
export type TaskCompleted = typeof TaskCompleted.Type;

export const TaskCancelled = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("TaskCancelled"),
  before: Task,
  after: Task,
  next_occurrences: Schema.Array(Occurrence),
});
export type TaskCancelled = typeof TaskCancelled.Type;

export const TaskReopened = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("TaskReopened"),
  before: Task,
  after: Task,
});
export type TaskReopened = typeof TaskReopened.Type;

const TaskDeletedV1 = Schema.Struct({
  dependencies: Schema.optionalKey(Schema.Never),
  ...eventFields,
  kind: Schema.Literal("TaskDeleted"),
  before: Task,
  after: Task,
});
export const TaskDeleted = Schema.Union([
  TaskDeletedV1,
  Schema.Struct({
    ...TaskDeletedV1.fields,
    entity_version: Schema.Literal(2),
    dependencies: DependencyChanges,
  }),
]);
export type TaskDeleted = typeof TaskDeleted.Type;

export const AttachmentAdded = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("AttachmentAdded"),
  before: Task,
  after: Task,
});
export const AttachmentRemoved = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("AttachmentRemoved"),
  before: Task,
  after: Task,
});

export const TaskPurged = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("TaskPurged"),
  task_id: TaskId,
  before: Task,
});
export type TaskPurged = typeof TaskPurged.Type;

export const TaskRevertedV1 = Schema.Struct({
  dependencies: Schema.optionalKey(Schema.Never),
  ...eventFields,
  kind: Schema.Literal("TaskReverted"),
  original_seq: Sequence,
  tasks: Schema.Array(
    Schema.Struct({ before: Schema.NullOr(Task), after: Schema.NullOr(Task) }),
  ),
  series: Schema.Array(
    Schema.Struct({
      before: Schema.NullOr(Series),
      after: Schema.NullOr(Series),
    }),
  ),
});
export const TaskReverted = Schema.Union([
  TaskRevertedV1,
  Schema.Struct({
    ...TaskRevertedV1.fields,
    entity_version: Schema.Literal(2),
    dependencies: DependencyChanges,
  }),
]);
export type TaskReverted = typeof TaskReverted.Type;

const TaskMovedOutV1 = Schema.Struct({
  dependencies: Schema.optionalKey(Schema.Never),
  ...eventFields,
  kind: Schema.Literal("TaskMovedOut"),
  move_id: Schema.NonEmptyString,
  original_seq: Schema.NullOr(Sequence),
  task: Task,
});
export const TaskMovedOut = Schema.Union([
  TaskMovedOutV1,
  Schema.Struct({
    ...TaskMovedOutV1.fields,
    entity_version: Schema.Literal(2),
    dependencies: DependencyChanges,
  }),
]);
export const TaskMovedIn = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("TaskMovedIn"),
  project: Schema.optionalKey(Schema.NullOr(Project)),
  tags: Schema.optionalKey(Schema.Array(Tag)),
  move_id: Schema.NonEmptyString,
  original_seq: Schema.NullOr(Sequence),
  task: Task,
});

const dependencyFields = {
  ...eventFields,
  dependent_id: TaskId,
  blocker_id: TaskId,
  from_version: Version,
  to_version: Version,
};
export const DependencyAdded = Schema.Struct({
  ...dependencyFields,
  kind: Schema.Literal("DependencyAdded"),
});
export const DependencyRemoved = Schema.Struct({
  ...dependencyFields,
  kind: Schema.Literal("DependencyRemoved"),
});

export const Event = Schema.Union([
  DependencyAdded,
  DependencyRemoved,
  AttachmentAdded,
  AttachmentRemoved,
  TaskMovedOut,
  TaskMovedIn,
  TaskCreated,
  TaskEdited,
  TaskCompleted,
  TaskCancelled,
  TaskReopened,
  TaskDeleted,
  TaskPurged,
  TaskReverted,
]);
export type Event = typeof Event.Type;

export const TaskMutationKind = Schema.Literals([
  "DependencyAdded",
  "DependencyRemoved",
  "AttachmentAdded",
  "AttachmentRemoved",
  "TaskMovedOut",
  "TaskMovedIn",
  "TaskCreated",
  "TaskEdited",
  "TaskCompleted",
  "TaskCancelled",
  "TaskReopened",
  "TaskDeleted",
  "TaskPurged",
  "TaskReverted",
]);
export type TaskMutationKind = typeof TaskMutationKind.Type;

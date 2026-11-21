import {
  CreateTask,
  type DependencyIntent,
  EditTask,
  InstantInput,
  RecurrenceEditInput,
  RecurrenceInput,
  TaskIdInput,
  type TaskWriteCommand,
  Version,
} from "@todo/domain";
import { Schema } from "effect";

export const taskIdInput = TaskIdInput;
export const instantInput = InstantInput;
const CreateCommand = Schema.Struct({
  ...CreateTask.fields,
  kind: Schema.Literal("CreateTask"),
  id: taskIdInput,
});

const SeriesCreateCommand = Schema.Struct({
  ...CreateCommand.fields,
  kind: Schema.Literal("CreateSeries"),
  recurrence: RecurrenceInput,
});

const editTarget = Schema.Struct({
  kind: Schema.Literal("EditTask"),
  id: taskIdInput,
  expectedVersion: Version,
});

const EditCommand = Schema.Struct({
  ...editTarget.fields,
  changes: EditTask.fields.changes,
});

const SeriesEditCommand = Schema.Struct({
  ...EditCommand.fields,
  kind: Schema.Literal("EditSeries"),
  recurrence: RecurrenceEditInput,
});

const SetRecurrenceCommand = Schema.Struct({
  ...SeriesEditCommand.fields,
  kind: Schema.Literal("SetRecurrence"),
  recurrence: Schema.NullOr(RecurrenceEditInput),
});

const SkipOccurrence = Schema.Struct({
  ...editTarget.fields,
  kind: Schema.Literal("SkipOccurrence"),
});

const transitionActions = Schema.Literals(["complete", "cancel", "reopen"]);
const TransitionTask = Schema.Struct({
  ...editTarget.fields,
  kind: Schema.Literal("TransitionTask"),
  action: transitionActions,
});

const DeleteTask = Schema.Struct({
  ...editTarget.fields,
  kind: Schema.Literal("DeleteTask"),
  with_dependencies: Schema.optionalKey(Schema.Boolean),
  dry_run: Schema.optionalKey(Schema.Boolean),
  dependency_fingerprint: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
  ),
});

const DependencyCommand = Schema.Struct({
  kind: Schema.Literals(["AddDependency", "RemoveDependency"]),
  dependent_id: taskIdInput,
  blocker_id: taskIdInput,
  expectedVersion: Version,
});

export type DependencyCommand = typeof DependencyCommand.Type;

export function dependencyIntent(command: DependencyCommand): DependencyIntent {
  return {
    action: command.kind === "AddDependency" ? "add" : "remove",
    dependent_id: command.dependent_id,
    blocker_id: command.blocker_id,
  };
}

const strict = { onExcessProperty: "error" } as const;
export const decodeCreate = Schema.decodeUnknownOption(CreateCommand, strict);
export const decodeEdit = Schema.decodeUnknownOption(EditCommand, strict);
export const decodeSeriesCreate = Schema.decodeUnknownOption(
  SeriesCreateCommand,
  strict,
);
export const decodeSeriesEdit = Schema.decodeUnknownOption(
  SeriesEditCommand,
  strict,
);
export const decodeSetRecurrence = Schema.decodeUnknownOption(
  SetRecurrenceCommand,
  strict,
);
export const decodeSkipOccurrence = Schema.decodeUnknownOption(
  SkipOccurrence,
  strict,
);
export const decodeEditTarget = Schema.decodeUnknownOption(editTarget);
export const decodeTransition = Schema.decodeUnknownOption(
  TransitionTask,
  strict,
);
export const decodeDelete = Schema.decodeUnknownOption(DeleteTask, strict);
export const decodeDependency = Schema.decodeUnknownOption(
  DependencyCommand,
  strict,
);

export type TaskCommand = TaskWriteCommand | DependencyCommand;

import {
  type DependencyIntent,
  type EditTaskCommand,
  Instant,
  TaskDetails,
  TaskId,
  type TaskWriteCommand,
  Version,
} from "@todo/domain";
import { Schema, Struct } from "effect";

const fields = {
  title: TaskDetails.fields.title.check(
    Schema.isPattern(/\S/),
    Schema.isMaxLength(1_000),
  ),
  description: Schema.NullOr(Schema.String.check(Schema.isMaxLength(100_000))),
  priority: TaskDetails.fields.priority,
  energy: TaskDetails.fields.energy,
  estimate_min: TaskDetails.fields.estimate_min,
  source: Schema.Literals(["manual", "agent", "import"]),
  scheduled_at: TaskDetails.fields.scheduled_at.check(
    Schema.makeFilter(
      (time) => time === null || JSON.stringify(time).length <= 128,
    ),
  ),
  due_at: TaskDetails.fields.due_at.check(
    Schema.makeFilter(
      (time) => time === null || JSON.stringify(time).length <= 128,
    ),
  ),
};

export const taskIdInput = TaskId.check(Schema.isMaxLength(200));
export const instantInput = Instant.check(Schema.isMaxLength(40));

const CreateTask = Schema.Struct({
  ...Struct.map(fields, Schema.optionalKey),
  kind: Schema.Literal("CreateTask"),
  id: taskIdInput,
  title: fields.title,
});

const editTarget = Schema.Struct({
  kind: Schema.Literal("EditTask"),
  id: taskIdInput,
  expectedVersion: Version,
});

const EditTask = Schema.Struct({
  ...editTarget.fields,
  changes: Schema.Struct(Struct.map(fields, Schema.optionalKey)),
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

const deferredChanges = [
  "external_id",
  "project_id",
  "project_name",
  "tags",
  "tag_names",
] as const satisfies readonly (keyof EditTaskCommand["changes"])[];
const deferredCreate = [
  ...deferredChanges,
  "depends_on",
  "attachments",
] as const;

export function hasDeferredFields(
  command: Extract<TaskWriteCommand, { kind: "CreateTask" | "EditTask" }>,
) {
  if (command.kind === "CreateTask")
    return deferredCreate.some((field) => Object.hasOwn(command, field));
  return (
    command.changes != null &&
    deferredChanges.some((field) => Object.hasOwn(command.changes, field))
  );
}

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
export const decodeCreate = Schema.decodeUnknownOption(CreateTask, strict);
export const decodeEdit = Schema.decodeUnknownOption(EditTask, strict);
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

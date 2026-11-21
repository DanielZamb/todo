import { TagId, TaskDetails, Version } from "@todo/domain";
import { Schema, Struct } from "effect";
import { AttachmentInput } from "./attachment-input.ts";
import {
  DescriptionInput,
  ExternalIdInput,
  inputLimits,
  limitedItems,
  NameInput,
  TagNamesInput,
  TaskIdInput,
  TaskTimeInput,
  TitleInput,
} from "./input-limits.ts";

const TaskInput = Schema.Struct({
  ...TaskDetails.fields,
  description: Schema.NullOr(DescriptionInput),
  scheduled_at: Schema.NullOr(TaskTimeInput),
  due_at: Schema.NullOr(TaskTimeInput),
  external_id: Schema.NullOr(ExternalIdInput),
  project_name: NameInput,
  tag_names: TagNamesInput,
  tags: limitedItems(TagId, inputLimits.tagsPerTask),
  title: TitleInput,
  source: Schema.Literals(["manual", "agent", "import"]),
});
export const TaskPatch = TaskInput.mapFields(Struct.map(Schema.optionalKey));
export const CreateTask = Schema.Struct({
  depends_on: Schema.optionalKey(
    limitedItems(TaskIdInput, 13).check(
      Schema.makeFilter(
        (ids) =>
          new Set(ids).size === ids.length ||
          "Each Dependency must occur once.",
      ),
    ),
  ),
  attachments: Schema.optionalKey(
    limitedItems(AttachmentInput, inputLimits.attachmentsPerTask),
  ),
  ...TaskPatch.fields,
  title: TaskInput.fields.title,
});
export type CreateTask = typeof CreateTask.Type;
export const EditTask = Schema.Struct({
  from_version: Version,
  changes: TaskPatch,
});
export type EditTask = typeof EditTask.Type;
export const TransitionTask = Schema.Struct({
  from_version: Version,
  action: Schema.Literals(["complete", "cancel", "reopen"]),
});
export type TransitionTask = typeof TransitionTask.Type;

export const DeletePreviewConfirmationDescription =
  "Confirm with the Version you sent for the preview (confirm_from_version) and the returned fingerprint. The Task in a preview is the projected result; its Version is not the one to send.";
export const DeleteConfirmationVersion = Version.annotate({
  description: DeletePreviewConfirmationDescription,
});

export const DeleteTask = Schema.Struct({
  from_version: Version.annotate({
    description: DeletePreviewConfirmationDescription,
  }),
  with_dependencies: Schema.optionalKey(Schema.Boolean),
  dry_run: Schema.optionalKey(Schema.Boolean),
  dependency_fingerprint: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
  ),
});
export type DeleteTask = typeof DeleteTask.Type;

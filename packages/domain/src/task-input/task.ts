import { Schema, Struct } from "effect";
import { TagId, Version } from "../entities/ids.ts";
import { TaskDetails } from "../entities/task.ts";
import { AttachmentInput } from "./attachment.ts";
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
} from "./limits.ts";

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

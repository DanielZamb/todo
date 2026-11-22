import { Schema } from "effect";
import { Version } from "../entities/ids.ts";
import { limitedItems, TaskIdInput } from "./limits.ts";
import { TaskPatch } from "./task.ts";

const item = Schema.Struct({ task_id: TaskIdInput, from_version: Version });
const {
  title,
  description,
  priority,
  project_name,
  tag_names,
  due_at,
  scheduled_at,
  energy,
  estimate_min,
} = TaskPatch.fields;

export const BatchEditRequest = Schema.Struct({
  items: limitedItems(item, 1000).check(
    Schema.isMinLength(1),
    Schema.makeFilter(
      (items) =>
        new Set(items.map(({ task_id }) => task_id)).size === items.length ||
        "Each Task id must occur once.",
    ),
  ),
  changes: Schema.Struct({
    title,
    description,
    priority,
    project_name,
    tag_names,
    due_at,
    scheduled_at,
    energy,
    estimate_min,
  }).check(Schema.isBetweenProperties(1, 1)),
  dry_run: Schema.optionalKey(Schema.Boolean),
});
export type BatchEditRequest = typeof BatchEditRequest.Type;

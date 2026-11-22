import { Schema } from "effect";
import { TagId, Version } from "../entities/ids.ts";
import { AttachmentInput } from "./attachment.ts";
import {
  ExternalIdInput,
  inputLimits,
  limitedItems,
  NameInput,
  TagNamesInput,
  TaskIdInput,
} from "./limits.ts";
import { TaskPatch } from "./task.ts";

export const ImportItem = Schema.Struct({
  depends_on: Schema.optionalKey(
    limitedItems(ExternalIdInput, 13).check(
      Schema.makeFilter(
        (ids) =>
          new Set(ids).size === ids.length ||
          "Each Dependency external id must occur once.",
      ),
    ),
  ),
  attachments: Schema.optionalKey(
    limitedItems(AttachmentInput, inputLimits.attachmentsPerTask),
  ),
  ...TaskPatch.fields,
  external_id: ExternalIdInput,
  project_name: Schema.optionalKey(Schema.NullOr(NameInput)),
  tags: Schema.optionalKey(
    Schema.NullOr(limitedItems(TagId, inputLimits.tagsPerTask)),
  ),
  tag_names: Schema.optionalKey(Schema.NullOr(TagNamesInput)),
  status: Schema.optionalKey(Schema.Literals(["open", "done", "cancelled"])),
  task_id: Schema.optionalKey(Schema.NullOr(TaskIdInput)),
  from_version: Schema.optionalKey(Schema.NullOr(Version)),
});
export type ImportItem = typeof ImportItem.Type;

export const ImportCancellation = Schema.Struct({
  external_id: Schema.NonEmptyString,
  task_id: TaskIdInput,
  from_version: Version,
});
export type ImportCancellation = typeof ImportCancellation.Type;

export const ImportRequest = Schema.Struct({
  file_name: Schema.optionalKey(
    Schema.NonEmptyString.check(Schema.isMaxLength(480)),
  ),
  items: limitedItems(Schema.Json, 1000),
  dry_run: Schema.optionalKey(Schema.Boolean),
  close_missing: Schema.optionalKey(Schema.Boolean),
  close_missing_candidates: Schema.optionalKey(
    limitedItems(ImportCancellation, 10_000),
  ),
});
export type ImportRequest = typeof ImportRequest.Type;

export function importHasWork(input: ImportRequest) {
  return (
    input.items.length > 0 ||
    (input.close_missing === true &&
      (input.close_missing_candidates?.length ?? 0) > 0)
  );
}

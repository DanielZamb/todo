import { Schema } from "effect";
import { ProjectId, TagId, Version } from "../entities/ids.ts";
import type { Task } from "../entities/task.ts";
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

/** Which absent Tasks `close_missing` may cancel. With both fields, a Task must match both. */
export const ImportCloseScope = Schema.Struct({
  project_id: Schema.optionalKey(ProjectId),
  external_id_prefix: Schema.optionalKey(ExternalIdInput),
}).check(
  Schema.makeFilter(
    (scope) =>
      scope.project_id !== undefined ||
      scope.external_id_prefix !== undefined ||
      "Name a Project or an external id prefix.",
  ),
);
export type ImportCloseScope = typeof ImportCloseScope.Type;

/**
 * `replace` makes an item's `depends_on` its Task's whole list of Dependencies. `add` only adds the ones it names, so
 * a Dependency made outside the file stays.
 */
export const ImportDependsOnMode = Schema.Literals(["replace", "add"]);
export type ImportDependsOnMode = typeof ImportDependsOnMode.Type;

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
  /** Without it, every absent Task that has an external id. */
  close_missing_scope: Schema.optionalKey(ImportCloseScope),
  /** `replace` when absent. */
  depends_on_mode: Schema.optionalKey(ImportDependsOnMode),
});
export type ImportRequest = typeof ImportRequest.Type;

/** Whether `close_missing` may cancel this Task: it is live, came from an import and is in the scope. */
export function closesWhenMissing(
  task: Task,
  scope: ImportCloseScope | undefined,
): task is Task & { readonly external_id: string } {
  return (
    task.deleted_at === null &&
    !!task.external_id &&
    (task.status === "open" || task.status === "snoozed") &&
    (scope?.project_id === undefined || task.project_id === scope.project_id) &&
    (scope?.external_id_prefix === undefined ||
      task.external_id.startsWith(scope.external_id_prefix))
  );
}

export function importHasWork(input: ImportRequest) {
  return (
    input.items.length > 0 ||
    (input.close_missing === true &&
      (input.close_missing_candidates?.length ?? 0) > 0)
  );
}

import { TaskWrite } from "@todo/contract";
import { Schema } from "effect";

const TransferResult = Schema.Struct({
  source_id: Schema.String,
  target_id: Schema.NullOr(Schema.String),
  outcome: Schema.String,
  occurrence_as_plain_task: Schema.Boolean,
  current_version: Schema.optionalKey(Schema.Int),
  message: Schema.optionalKey(Schema.String),
  details: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
  removed_dependencies: TaskWrite.fields.removed_dependencies,
  affected_versions: TaskWrite.fields.affected_versions,
});

/** What `todo move` and `todo copy` print as JSON: per-Task results, and the failure fields when one failed. */
export const TransferResponse = Schema.Struct({
  generated_at: Schema.String,
  dry_run: Schema.Boolean,
  results: Schema.Array(TransferResult),
  exit_code: Schema.optionalKey(Schema.Literals([1, 2, 3, 4])),
  exit_meaning: Schema.optionalKey(Schema.String),
  code: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  details: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
});

import { Schema } from "effect";
import { RowDetails, TransferDetails } from "./error-shape.ts";
import { OperationPosition15 } from "./output-shapes.ts";
import { RemoveResponse } from "./remove-shape.ts";

// What `todo move` and `todo copy` print as JSON (P2 56ed3610). Candidate 15's `TransferResult` and `TransferResponse`
// (transfer-schema.ts:14, 34), a schema encode: the keys of a row, in its order (the managed-image counts a previewed Copy
// reports follow `occurrence_as_plain_task`), and a `details` that is candidate 15's closed union, never a record. The
// Dependency edges and Version changes of a row are the ones the `rm` report prints (remove-shape.ts), cut to the same lists.

export const TransferRow = Schema.Struct({
  source_id: Schema.String,
  target_id: Schema.NullOr(Schema.String),
  outcome: Schema.String,
  occurrence_as_plain_task: Schema.Boolean,
  managed_image_count: Schema.optionalKey(Schema.Int),
  managed_image_bytes: Schema.optionalKey(Schema.Int),
  current_version: Schema.optionalKey(Schema.Int),
  message: Schema.optionalKey(Schema.String),
  details: Schema.optionalKey(RowDetails),
  removed_dependencies: RemoveResponse.fields.removed_dependencies,
  affected_versions: RemoveResponse.fields.affected_versions,
});

/** What `todo move` and `todo copy` print as JSON: per-Task results, and the failure fields when one failed. */
export const TransferResponse = Schema.Struct({
  generated_at: Schema.String,
  dry_run: Schema.Boolean,
  results: Schema.Array(TransferRow),
  exit_code: Schema.optionalKey(Schema.Literals([1, 2, 3, 4])),
  exit_meaning: Schema.optionalKey(
    Schema.Literals([
      "runtime failure",
      "validation or usage",
      "not found or auth missing",
      "Conflict",
    ]),
  ),
  code: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  details: Schema.optionalKey(TransferDetails),
});

/** What the command prints: the report, then the highest position it committed, which the rewrite adds. */
export const TransferPrint = Schema.Struct({
  ...TransferResponse.fields,
  operation_position: Schema.optionalKey(OperationPosition15),
});

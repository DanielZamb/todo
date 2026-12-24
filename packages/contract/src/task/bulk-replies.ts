import { Instant, ProfileId, SnapshotId, TaskId, Version } from "@todo/domain";
import { Schema } from "effect";
import { operationPositionField } from "../history/position.ts";
import { exitStatusFields } from "../http/exit-status.ts";
import { DependencyError } from "./dependencies.ts";

const lookupFields = {
  profile: Schema.optionalKey(
    Schema.Struct({ id: ProfileId, name: Schema.String }),
  ),
  task_id: Schema.optionalKey(Schema.String),
  recovery: Schema.optionalKey(Schema.String),
};
const current_version = Schema.NullOr(Version);
const error = (exit: 2 | 3 | 4) => ({
  ...exitStatusFields(exit),
  code: Schema.String,
  message: Schema.String,
});
const batchErrors = Schema.Union(
  ([2, 3, 4] as const).map((exit) =>
    Schema.Struct({
      ...error(exit),
      generated_at: Instant,
      details: Schema.Struct({ current_version, ...lookupFields }),
    }),
  ),
);
const batchRow = {
  task_id: TaskId,
  from_version: Version,
  current_version,
};
export const BatchEditRow = Schema.Union([
  Schema.Struct({ ...batchRow, outcome: Schema.Literal("updated") }),
  Schema.Struct({
    ...batchRow,
    outcome: Schema.Literal("rejected"),
    error: batchErrors,
  }),
]);
export type BatchEditRow = typeof BatchEditRow.Type;
export const BatchEditReport = Schema.Struct({
  ...operationPositionField,
  generated_at: Instant,
  dry_run: Schema.Boolean,
  items: Schema.Array(BatchEditRow),
  totals: Schema.Struct({ updated: Schema.Int, rejected: Schema.Int }),
});
export type BatchEditReport = typeof BatchEditReport.Type;

const importErrors = Schema.Union(
  ([2, 4] as const).map((exit) =>
    Schema.Struct({
      ...error(exit),
      details: Schema.optionalKey(
        Schema.Struct({
          ...lookupFields,
          dependency_error: Schema.optionalKey(DependencyError),
          current_version,
        }),
      ),
    }),
  ),
);
const importRow = {
  external_id: Schema.String,
  task_id: Schema.NullOr(TaskId),
  from_version: Schema.NullOr(Version),
  changed_fields: Schema.Array(Schema.String),
};
export const ImportRow = Schema.Union([
  Schema.Struct({
    ...importRow,
    outcome: Schema.Literals(["created", "updated", "unchanged"]),
  }),
  Schema.Struct({
    ...importRow,
    outcome: Schema.Literal("rejected"),
    error: importErrors,
  }),
]);
export type ImportRow = typeof ImportRow.Type;
export const ImportReport = Schema.Struct({
  ...operationPositionField,
  generated_at: Instant,
  dry_run: Schema.Boolean,
  items: Schema.Array(ImportRow),
  totals: Schema.Struct({
    created: Schema.Int,
    updated: Schema.Int,
    unchanged: Schema.Int,
    rejected: Schema.Int,
  }),
  /** The automatic Owner Snapshot from just before an apply. Absent in a dry run, and when nothing was sent. */
  snapshot_id: Schema.optionalKey(SnapshotId),
});
export type ImportReport = typeof ImportReport.Type;

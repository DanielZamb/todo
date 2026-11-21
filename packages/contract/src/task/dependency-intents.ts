import {
  Instant,
  limitedItems,
  TaskId,
  TaskIdInput,
  Version,
} from "@todo/domain";
import { Schema } from "effect";
import { operationPositionField } from "../history/position.ts";
import { exitStatusFields } from "../http/exit-status.ts";
import {
  DependencyWarning,
  taskDependencyErrors as errors,
} from "./dependencies.ts";

export const DependRequest = Schema.Struct({
  blocker_id: TaskIdInput,
  from_version: Version,
});
export type DependRequest = typeof DependRequest.Type;

const item = Schema.Struct({
  action: Schema.Literals(["depend", "undepend"]),
  dependent_id: TaskIdInput,
  ...DependRequest.fields,
});
export const BatchEdgeRequest = Schema.Struct({
  items: limitedItems(item, 1000).check(Schema.isMinLength(1)),
  dry_run: Schema.optionalKey(Schema.Boolean),
});
export type BatchEdgeRequest = typeof BatchEdgeRequest.Type;

const edgeFields = {
  generated_at: Instant,
  dependent_id: TaskId,
  blocker_id: TaskId,
  from_version: Version,
  to_version: Version,
};

const seq = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
const warnings = Schema.Array(DependencyWarning);
const emptyWarnings = Schema.Tuple([]);
const unchanged = {
  ...edgeFields,
  outcome: Schema.Literal("unchanged"),
  seq: Schema.Null,
  warnings: emptyWarnings,
};
const added = {
  ...edgeFields,
  outcome: Schema.Literal("added"),
  seq,
  warnings,
};
const removed = {
  ...edgeFields,
  outcome: Schema.Literal("removed"),
  seq,
  warnings: emptyWarnings,
};
export const AddedDependency = Schema.Union([
  Schema.Struct({ ...operationPositionField, ...added }),
  Schema.Struct(unchanged),
]);
export const RemovedDependency = Schema.Union([
  Schema.Struct({ ...operationPositionField, ...removed }),
  Schema.Struct(unchanged),
]);

const edgeVariants = [added, removed, unchanged] as const;
const edgeReport = Schema.Union(
  edgeVariants.map((fields) => Schema.Struct(fields)),
);
const previewEdge = Schema.Union(
  edgeVariants.map((fields) =>
    Schema.Struct({ ...fields, dry_run: Schema.Literal(true) }),
  ),
);

export const AdditionRefusal = Schema.Union([
  errors.profileMismatch,
  errors.cycle,
  errors.tooMany,
  errors.blocked,
]).annotate({ httpApiStatus: 422 });
export const RemovalRefusal = errors.profileMismatch.annotate({
  httpApiStatus: 422,
});
export type AdditionRefusal = typeof AdditionRefusal.Type;

const itemError = <const Code extends string, const Exit extends 1 | 2 | 3 | 4>(
  code: Code,
  exit: Exit,
) => ({
  ...exitStatusFields(exit),
  generated_at: Instant,
  code: Schema.Literal(code),
  message: Schema.String,
});
const index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const itemRefusal = <
  const Exit extends 1 | 2 | 3 | 4,
  S extends Schema.Constraint,
>(
  exit: Exit,
  error: S,
) => Schema.Struct({ index, exit_code: Schema.Literal(exit), error });

const itemRefusals = [
  itemRefusal(
    2,
    Schema.Union([
      errors.profileMismatch,
      errors.cycle,
      errors.tooMany,
      errors.blocked,
      Schema.Struct(itemError("invalid_args", 2)),
    ]),
  ),
  itemRefusal(
    4,
    Schema.Struct({
      ...itemError("occ_conflict", 4),
      details: Schema.Struct({ current_version: Version }),
    }),
  ),
  itemRefusal(
    3,
    Schema.Union([
      Schema.Struct(itemError("auth_required", 3)),
      Schema.Struct(itemError("forbidden", 3)),
    ]),
  ),
  itemRefusal(1, Schema.Struct(itemError("runtime", 1))),
] as const;
const batchResult = Schema.Union([
  Schema.Struct({ index, result: edgeReport }),
  ...itemRefusals,
]);
export type BatchEdgeResult = typeof batchResult.Type;

const applied = Schema.Struct({
  ...operationPositionField,
  generated_at: Instant,
  dry_run: Schema.Literal(false),
  results: Schema.Array(batchResult),
})
  .check(
    Schema.makeFilter(({ operation_position, results }) => {
      if (operation_position === undefined) return true;
      let last: number | undefined;
      for (const item of results) {
        if ("result" in item && item.result.outcome !== "unchanged")
          last = item.result.seq;
      }
      return (
        last === operation_position.seq ||
        "The operation position names the last committed item"
      );
    }),
  )
  .annotate({
    description:
      "An operation position, when present, names the last committed item. Unchanged and rejected items have no committed position.",
  });
const preview = Schema.Struct({
  generated_at: Instant,
  dry_run: Schema.Literal(true),
  results: Schema.Array(
    Schema.Union([
      Schema.Struct({ index, result: previewEdge }),
      ...itemRefusals,
    ]),
  ),
});
export const BatchEdgeReport = Schema.Union([applied, preview]);
export type BatchEdgeReport = typeof BatchEdgeReport.Type;

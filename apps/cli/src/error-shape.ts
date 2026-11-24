import {
  DependencyRejected,
  InvalidTask,
  NotFound,
  Version,
} from "@todo/contract";
import { Schema } from "effect";
import { freezeShape } from "./freeze-shape.ts";
import { ErrorResponse } from "./output.ts";
import { removeKeys } from "./remove-shape.ts";
import { ListTaskView } from "./task-output.ts";

// What the `details` of an error and of a transfer row print (P2 56ed3610). Candidate 15 prints an error through
// `ErrorResponse` (presentation.ts:187) and a `move`/`copy` row through `TransferResult` (transfer-schema.ts:14), schema
// encodes whose `details` are a union of closed structs: the Task that changed and its Version (`{current_version,
// latest}`), the Task lookup (`TaskLookupDetails`, task-lookup-error.ts:9), an `external_id` conflict
// (`ExternalIdConflictDetails`, presentation.ts:176) and the six Dependency errors (dependencies.ts:40-90). The rewrite
// printed what the server replied with (a decoded `Task` in `blockers` and `done_dependents`, the lookup's Profile) or
// what the CLI itself had put in a record, so a key the contract gains on any of them would reach the output. These are
// the contract's own structs cut to candidate 15's key lists (`detailKeys`), in its order; the Task is the one the rm
// report prints (`removeKeys`), and the Task that changed is the already-frozen view, which is never cut again (its keys
// hold the Task's list, and the cut would drop the view's own). The view is candidate 15's `TaskViewSchema` (presentation.ts:116),
// whose `attachments` is optional: a refusal lists them sparsely.

/** Candidate 15's key lists for the details, in its order; the Task and what it holds are the `rm` report's. */
// biome-ignore format: one key list per line
export const detailKeys: readonly (readonly string[])[] = [
  ...removeKeys,
  ["dependent_id", "blocker_id", "path"],
  ["dependent_id", "count", "limit"],
  ["task_id", "blockers"],
  ["task_id", "done_dependents", "follow_up_depends_on"],
  ["task_id", "dependencies", "flag"],
  ["dependent_id", "blocker_id", "profile_id"],
  ["profile", "task_id", "recovery"],
  ["id", "name"],
  ["external_id", "profile_id"],
];

/** The contract's details as it has them: the `external_id` conflict, the Task lookup and the six Dependency errors. */
export const detailSources = Schema.Union([
  InvalidTask.fields.details.schema,
  NotFound.fields.details.schema,
  ...DependencyRejected.members.map(({ fields }) => fields.details),
]);

/** The details cut to the lists, in one walk, so a definition they share (the Task, the edge) is one in every union below. */
export const cutDetails = (sources: typeof detailSources) =>
  freezeShape(sources, detailKeys);

const [externalId, lookup, ...dependency] = cutDetails(detailSources).members;

/** The Task that changed, as the refusal reports it: its Version and its latest record. */
export const ConflictDetails = Schema.Struct({
  current_version: Version,
  latest: ListTaskView,
});

/** The visible Task count a `profile delete` refusal reports (`d9a9ef9a:presentation.ts:196`). */
export const ProfileDeleteDetails = Schema.Struct({
  visible_task_count: Schema.Int,
});

/**
 * The words of `--filter` that name no filter (a rewrite addition: candidate 15 has no typed filter, so it has no list to
 * follow). The keys are the ones the parser reports for each word, in the order it builds them.
 */
export const FilterWordErrors = Schema.Struct({
  errors: Schema.Array(
    Schema.Struct({
      kind: Schema.Literals([
        "unknown-word",
        "incomplete-word",
        "invalid-value",
        "invalid-quote",
      ]),
      start: Schema.Int,
      end: Schema.Int,
      word: Schema.String,
    }),
  ),
});

/** The `details` of a transfer row: candidate 15's `external_id` conflict, Task lookup and Dependency errors. */
export const RowDetails = Schema.Union([externalId, lookup, ...dependency]);

/** The `details` of an error: the Task that changed, Profile deletion count, the Task lookup and the Dependency errors. */
export const CliErrorDetails = Schema.Union([
  ConflictDetails,
  ProfileDeleteDetails,
  lookup,
  ...dependency,
  FilterWordErrors,
]);

/** The `details` a transfer report's failure fields print: the first refusal's, or the Task that changed. */
export const TransferDetails = Schema.Union([
  ConflictDetails,
  externalId,
  lookup,
  ...dependency,
]);

export type FailureDetails = typeof CliErrorDetails.Type;

/** The published and printed error: the shared fields, and `details` cut to the lists above. */
export const CliErrorResponse = Schema.Union(
  ErrorResponse.members.map(({ fields }) =>
    Schema.Struct({
      ...fields,
      details: Schema.optionalKey(CliErrorDetails),
    }),
  ),
);

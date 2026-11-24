import { Task, TaskWrite } from "@todo/contract";
import { Schema, Struct } from "effect";
import { freezeShape } from "./freeze-shape.ts";

// What `todo rm` prints (P2 56ed3610). Candidate 15 prints its delete report raw (main.ts:1596: `JSON.stringify({ ...report,
// status: "deleted" })`), and the report's Task is its own `Task` object; `todo schema rm` publishes `DeleteReport`
// (dependency-contract.ts:121) with `status`. The rewrite prints the Task the server replied with, so a field the contract
// or the server gains on the Task, an attachment, a time, an Occurrence, an edge, a Version change or the position would
// reach the output. The response schema is cut to these lists, each in candidate 15's order with the Ledger's approved
// difference (one `version` where candidate 15 has `entity_version` and `row_version`): `Task` (entities.ts:93), the time
// (time.ts:29,36), the attachments (attachments.ts:35-62), `OccurrenceOrigin` (entities.ts:85), `Edge` and `VersionChange`
// (dependencies.ts:7,13) and the position (committed-operations.ts:15).

/** Candidate 15's key lists for the Task and what it holds, in its order. */
// biome-ignore format: one key list per line
export const removeKeys: readonly (readonly string[])[] = [
  ["title", "description", "project_id", "priority", "scheduled_at", "due_at", "energy", "estimate_min", "source", "tags", "attachments", "external_id", "id", "profile_id", "version", "status", "occurrence", "legacy_series_detached", "created_at", "updated_at", "completed_at", "deleted_at"],
  ["kind", "utc", "time_zone"],
  ["kind", "date"],
  ["id", "name", "label", "added_at", "kind", "path"],
  ["id", "name", "label", "added_at", "kind", "path", "byte_size"],
  ["id", "name", "label", "added_at", "kind", "url"],
  ["id", "series_id", "date", "time"],
  ["profile_id", "dependent_id", "blocker_id"],
  ["id", "from_version", "to_version", "updated_at"],
  ["generation", "seq"],
];

const generated = { generated_at: Schema.String };
const removeBase = Schema.Struct({
  ...generated,
  status: Schema.Literals(["deleted", "cancelled", "would_purge"]),
  task: Schema.optionalKey(Task),
  ...Struct.pick(TaskWrite.fields, [
    "removed_dependencies",
    "affected_versions",
    "dependency_fingerprint",
    "confirm_from_version",
    "dry_run",
    "operation_position",
  ]),
});

/** The remove report's schema with every nested struct cut to candidate 15's lists. */
export const removeShape = <S extends Schema.Constraint>(base: S): S =>
  freezeShape(base, removeKeys);
export { removeBase };

/** The published response of `todo rm`. */
export const RemoveResponse = removeShape(removeBase);

/** What `rm` prints, in candidate 15's order: the report, then `status`, then the position the rewrite adds. */
export const RemovePrint = Schema.Struct({
  generated_at: RemoveResponse.fields.generated_at,
  task: RemoveResponse.fields.task,
  removed_dependencies: RemoveResponse.fields.removed_dependencies,
  affected_versions: RemoveResponse.fields.affected_versions,
  dependency_fingerprint: RemoveResponse.fields.dependency_fingerprint,
  confirm_from_version: RemoveResponse.fields.confirm_from_version,
  dry_run: RemoveResponse.fields.dry_run,
  status: RemoveResponse.fields.status,
  operation_position: RemoveResponse.fields.operation_position,
});

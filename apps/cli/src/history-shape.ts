import { OpLogEntry } from "@todo/contract";
import { freezeShape } from "./freeze-shape.ts";

// The History entries the CLI prints (P2 56ed3610). `todo history` prints the decoded entries a server returns, through
// candidate 15's `HistoryResponse` (presentation.ts:212), a schema encode of `OpLogEntry` (events.ts:348): a key that
// schema does not name is dropped, and the keys of every nested object come out in its order. The rewrite's contract holds
// the same entries and the server may add a field to any of them (an Actor's kind and label, say), so the entry schema
// printed is the contract's with every struct cut to candidate 15's key list: `historyKeys` below, each list in
// candidate 15's order (events.ts for the events, entities.ts for `Task` (the History snapshot, whose `entity_version` and
// `row_version` follow `profile_id`, where the rewrite's HistoricalTask put them last), `Series`, `Project`, `Tag`,
// `Profile`, time and the Recurrence, attachments.ts for the attachments, dependencies.ts for the edges and the
// Version changes and the Dependency errors in a rejection's witness). A struct takes the largest list its keys contain, so
// a field the contract gains is cut and a struct the contract has not changed prints as candidate 15's does.
//
// The rebuild is generic: `mapStructs` walks a schema and rebuilds every struct from the fields a function returns,
// keeping each union, array, optional key, annotation (identifier, description) and check, and each shared definition
// shared (so the published document stays the same shape).

/** Candidate 15's key lists, in its order. One list per line: a list is read against candidate 15's struct, not wrapped. */
// biome-ignore format: one key list per line
export const historyKeys: readonly (readonly string[])[] = [
  ["seq", "actor", "profile", "from_version", "event", "to_version", "outcome", "reason"],
  ["entity_version", "occurred_at", "dependent_id", "blocker_id", "from_version", "to_version", "kind"],
  ["entity_version", "occurred_at", "kind", "before", "after"],
  ["title", "description", "project_id", "priority", "scheduled_at", "due_at", "energy", "estimate_min", "source", "tags", "attachments", "external_id", "id", "profile_id", "entity_version", "row_version", "status", "occurrence", "legacy_series_detached", "created_at", "updated_at", "completed_at", "deleted_at"],
  ["kind", "utc", "time_zone"],
  ["kind", "date"],
  ["id", "name", "label", "added_at", "kind", "path"],
  ["id", "name", "label", "added_at", "kind", "path", "byte_size"],
  ["id", "name", "label", "added_at", "kind", "url"],
  ["id", "series_id", "date", "time"],
  ["dependencies", "entity_version", "occurred_at", "kind", "move_id", "original_seq", "task"],
  ["added", "removed", "versions"],
  ["profile_id", "dependent_id", "blocker_id"],
  ["id", "from_version", "to_version", "updated_at"],
  ["entity_version", "occurred_at", "kind", "project", "tags", "move_id", "original_seq", "task"],
  ["id", "profile_id", "name", "created_at", "updated_at"],
  ["id", "profile_id", "name"],
  ["dependencies", "entity_version", "occurred_at", "kind", "copied_from", "task", "series", "project", "tags"],
  ["profile_id", "profile_name", "source_task_id"],
  ["id", "profile_id", "entity_version", "row_version", "recurrence", "task", "created_at", "updated_at", "deleted_at"],
  ["dtstart", "rrule", "exdate"],
  ["title", "description", "project_id", "priority", "scheduled_at", "due_at", "energy", "estimate_min", "source", "tags"],
  ["entity_version", "occurred_at", "kind", "before", "after", "series_before", "series_after", "project_before", "project_after", "tags_before", "tags_after"],
  ["entity_version", "occurred_at", "kind", "before", "after", "next_occurrences"],
  ["dependencies", "entity_version", "occurred_at", "kind", "before", "after"],
  ["entity_version", "occurred_at", "kind", "task_id", "before"],
  ["dependencies", "entity_version", "occurred_at", "kind", "original_seq", "tasks", "series"],
  ["before", "after"],
  ["entity_version", "occurred_at", "kind", "action", "credential_id"],
  ["entity_version", "occurred_at", "kind", "profile", "access_token_ids"],
  ["id", "name", "created_at", "updated_at"],
  ["entity_version", "occurred_at", "kind", "task_id", "due_at", "task_version", "title"],
  ["entity_version", "occurred_at", "kind", "generation", "snapshot_id"],
  ["entity_version", "occurred_at", "kind", "original_kind", "attempted_kind", "task_ids", "replay"],
  ["dependencies", "tasks", "series", "projects", "tags", "versions", "series_versions"],
  ["id", "version"],
  ["entity_version", "occurred_at", "kind", "attempted_kind", "task_id", "violations", "details"],
  ["field", "received", "code"],
  ["witness", "truncated", "total"],
  ["generated_at", "message", "exit_code", "exit_meaning", "code", "details"],
  ["dependent_id", "blocker_id", "path"],
  ["dependent_id", "count", "limit"],
  ["task_id", "blockers"],
  ["task_id", "done_dependents", "follow_up_depends_on"],
  ["task_id", "dependencies", "flag"],
  ["dependent_id", "blocker_id", "profile_id"],
  ["entity_version", "occurred_at", "kind", "action", "code", "detail"],
  ["entity_version", "occurred_at", "kind", "code", "visible_task_count"],
];

/** A History entry as candidate 15 prints it. */
export const OpLogEntry15 = freezeShape(OpLogEntry, historyKeys);

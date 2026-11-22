import { OpLogEntry } from "@todo/contract";
import { Schema } from "effect";
import { pickInOrder } from "./output-shapes.ts";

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

type Node = any;

const hasStruct = (() => {
  const cache = new Map<Node, boolean>();
  const test = (node: Node): boolean => {
    if (node?.fields) return true;
    if (cache.has(node)) return cache.get(node) ?? false;
    let found = false;
    if (node?.members) found = node.members.some(test);
    else if (node?.value && node.ast?._tag === "Arrays")
      found = test(node.value);
    else if (node?.schema && node.ast?.context?.isOptional)
      found = test(node.schema);
    cache.set(node, found);
    return found;
  };
  return test;
})();

const withChecks = (built: Node, source: Node) =>
  source.ast.checks?.length ? built.check(...source.ast.checks) : built;

/**
 * The schema with every struct rebuilt from the fields `fields` returns for it, recursively. Unions, arrays, optional keys,
 * annotations and checks are kept, and a definition used twice is rebuilt once.
 */
export const mapStructs = <S extends Schema.Constraint>(
  schema: S,
  fields: (current: Record<string, Node>) => Record<string, Node>,
): S => {
  const seen = new Map<Node, Node>();
  const walk = (node: Node): Node => {
    if (!hasStruct(node)) return node;
    const known = seen.get(node);
    if (known !== undefined) return known;
    const built = rebuild(node);
    seen.set(node, built);
    return built;
  };
  const rebuild = (node: Node): Node => {
    if (node.fields) {
      const next = Object.fromEntries(
        Object.entries(fields(node.fields)).map(([key, each]) => [
          key,
          walk(each),
        ]),
      );
      return withChecks(
        Schema.Struct(next).annotate(node.ast.annotations ?? {}),
        node,
      );
    }
    if (node.members)
      return withChecks(
        Schema.Union(node.members.map(walk)).annotate(
          node.ast.annotations ?? {},
        ),
        node,
      );
    if (node.value && node.ast._tag === "Arrays")
      return withChecks(Schema.Array(walk(node.value)), node);
    if (node.schema && node.ast.context?.isOptional)
      return Schema.optionalKey(walk(node.schema));
    return node;
  };
  return walk(schema) as S;
};

// Whether `list` appears in `current` in that order, not necessarily next to each other.
const inOrder = (list: readonly string[], current: readonly string[]) => {
  let from = 0;
  for (const key of list) {
    const found = current.indexOf(key, from);
    if (found === -1) return false;
    from = found + 1;
  }
  return true;
};

// The largest list of the table that the struct's keys contain, or the keys it has when no list fits. Of two lists of the
// same size (the same keys in another order: the Dependency edge and the keys of a profile mismatch), the one in the order
// the struct already has.
const listFor = (
  table: readonly (readonly string[])[],
  current: readonly string[],
) => {
  const has = new Set(current);
  let best: readonly string[] | undefined;
  for (const list of table) {
    if (!list.every((key) => has.has(key))) continue;
    const size = best?.length ?? 0;
    if (
      list.length > size ||
      (list.length === size &&
        best !== undefined &&
        !inOrder(best, current) &&
        inOrder(list, current))
    )
      best = list;
  }
  return best ?? current;
};

/** The schema with every struct cut to the table's key lists, in their order. */
export const freezeShape = <S extends Schema.Constraint>(
  schema: S,
  table: readonly (readonly string[])[],
): S =>
  mapStructs(schema, (current) =>
    pickInOrder(current, listFor(table, Object.keys(current)) as never),
  );

/** A History entry as candidate 15 prints it. */
export const OpLogEntry15 = freezeShape(OpLogEntry, historyKeys);

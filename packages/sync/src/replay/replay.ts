import type { Task, TaskId } from "@todo/domain";
import {
  eventFacts,
  type OpLogEntry,
  type ReplayEvent,
} from "@todo/domain/history";
import type { ProfileFacts } from "../projection/derive.ts";
import { edgeKey } from "../projection/edge-key.ts";
import { replaySeries } from "./series.ts";

type Applied = {
  readonly kind: "applied";
  readonly facts: ProfileFacts;
  readonly seq: OpLogEntry["seq"];
};

export type ReplayBoundary =
  | { readonly kind: "skipped" }
  | { readonly kind: "generation_changed" }
  | { readonly kind: "scope_gone" };

export type ReplayResult = Applied | ReplayBoundary;

function applyFacts(facts: ProfileFacts, event: ReplayEvent): ProfileFacts {
  const profile = facts.profile.id;
  const changes = eventFacts(event, profile);
  const tasks = new Map(facts.tasks.map((row) => [row.id, row]));
  const edges = new Map(facts.dependencies.map((row) => [edgeKey(row), row]));
  const removedTasks = new Set<TaskId>();
  const redacted = new Set(
    event.kind === "TaskHistoryRedacted" ? event.task_ids : [],
  );

  const requireScope = (row: { readonly profile_id: typeof profile }) => {
    if (row.profile_id !== profile)
      throw new RangeError("Inconsistent Profile history");
  };

  for (const edge of changes.dependencies?.removed ?? []) {
    requireScope(edge);
    edges.delete(edgeKey(edge));
  }

  for (const { before, after } of changes.tasks ?? []) {
    if (
      (before && redacted.has(before.id)) ||
      (after && redacted.has(after.id))
    )
      throw new RangeError("Inconsistent redacted Task history");
    if (before) requireScope(before);
    if (after) {
      requireScope(after);
      if (before && before.id !== after.id)
        throw new RangeError("Inconsistent Task history");
      const { entity_version: _, row_version: version, ...task } = after;
      tasks.set(task.id, { ...task, version } satisfies Task);
    } else if (before) {
      tasks.delete(before.id);
      removedTasks.add(before.id);
    }
  }

  if (removedTasks.size) {
    for (const [key, edge] of edges) {
      if (
        removedTasks.has(edge.dependent_id) ||
        removedTasks.has(edge.blocker_id)
      )
        edges.delete(key);
    }
  }
  for (const edge of changes.dependencies?.added ?? []) {
    if (redacted.has(edge.dependent_id) || redacted.has(edge.blocker_id))
      continue;
    requireScope(edge);
    if (!tasks.has(edge.dependent_id) || !tasks.has(edge.blocker_id))
      throw new RangeError("Inconsistent Dependency history");
    edges.set(edgeKey(edge), edge);
  }
  for (const { id, to_version: version, updated_at } of changes.dependencies
    ?.versions ?? []) {
    const task = tasks.get(id);
    if (task) tasks.set(id, { ...task, version, updated_at });
    else if (event.kind !== "TaskHistoryRedacted")
      throw new RangeError("Inconsistent Dependency history");
  }

  function definitions<
    T extends { readonly id: string; readonly profile_id: typeof profile },
  >(current: readonly T[], additions: readonly T[] = []): readonly T[] {
    if (additions.length === 0) return current;
    const rows = new Map(current.map((row) => [row.id, row]));
    for (const row of additions) {
      requireScope(row);
      rows.set(row.id, row);
    }
    return [...rows.values()];
  }

  return {
    profile: facts.profile,
    tasks: [...tasks.values()],
    dependencies: [...edges.values()],
    projects: definitions(facts.projects, changes.projects),
    tags: definitions(facts.tags, changes.tags),
    series: replaySeries(facts.series, profile, event),
  };
}

/** Apply one decoded log entry to complete facts for one authorized Profile. */
export function replayOperation(
  facts: ProfileFacts,
  entry: OpLogEntry,
): ReplayResult {
  if (entry.outcome === "rejected") return { kind: "skipped" };
  const { event, seq } = entry;
  if (
    event.kind === "DatabaseRestored" ||
    event.kind === "TaskPurged" ||
    (event.kind === "TaskHistoryRedacted" &&
      event.original_kind === "TaskPurged")
  )
    return { kind: "generation_changed" };
  if (entry.profile !== facts.profile.id) return { kind: "skipped" };
  if (event.kind === "ProfileDeleted") {
    if (event.profile.id !== entry.profile)
      throw new RangeError("Inconsistent Profile history");
    return { kind: "scope_gone" };
  }
  if (event.kind === "AuthChanged" || event.kind === "ReminderFired")
    return { kind: "applied", facts, seq };
  return { kind: "applied", facts: applyFacts(facts, event), seq };
}

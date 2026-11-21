import assert from "node:assert/strict";
import type { Bootstrap, Patch } from "@todo/contract";
import type { DependencyEdge } from "@todo/domain";

const edgeKey = ({ dependent_id, blocker_id }: DependencyEdge) =>
  JSON.stringify([dependent_id, blocker_id]);

function replace<A>(
  rows: readonly A[],
  upserted: readonly A[],
  removed: readonly string[],
  key: (row: A) => string,
) {
  const merged = new Map(rows.map((row) => [key(row), row]));
  for (const id of removed) merged.delete(id);
  for (const row of upserted) merged.set(key(row), row);
  return [...merged.values()];
}

export function applyFeedPatch(state: Bootstrap, patch: Patch): Bootstrap {
  assert.equal(patch.predecessor, state.cursor);
  assert.equal(patch.profile_id, state.profile_id);
  assert.equal(patch.through.generation, state.through.generation);
  return {
    ...state,
    cursor: patch.cursor,
    through: patch.through,
    view_clock: patch.view_clock,
    tasks: replace(
      state.tasks,
      patch.tasks.upserted,
      patch.tasks.removed,
      (row) => row.id,
    ),
    graph: replace(
      state.graph,
      patch.graph.upserted,
      patch.graph.removed,
      (row) => row.task_id,
    ),
    dependencies: replace(
      state.dependencies,
      patch.dependencies.added,
      patch.dependencies.removed.map(edgeKey),
      edgeKey,
    ),
    catalog: patch.catalog ?? state.catalog,
  };
}

export function projectionValues({
  tasks,
  dependencies,
  graph,
  catalog,
}: Bootstrap) {
  return {
    tasks: tasks.slice().sort((a, b) => a.id.localeCompare(b.id)),
    graph: graph.slice().sort((a, b) => a.task_id.localeCompare(b.task_id)),
    dependencies: dependencies
      .slice()
      .sort((a, b) => edgeKey(a).localeCompare(edgeKey(b))),
    catalog,
  };
}

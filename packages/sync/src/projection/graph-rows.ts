import type { GraphRow } from "@todo/contract";
import {
  dependencyState,
  remainingEnergy,
  type TaskGraph,
  type TaskId,
} from "@todo/domain";

export function deriveGraphRows(
  graph: TaskGraph,
  dependencyOrder: readonly TaskId[],
): ReadonlyMap<TaskId, GraphRow> {
  const rows = new Map<TaskId, GraphRow>();
  for (const task_id of dependencyOrder) {
    let open_blocker_count = 0;
    for (const blocker of graph.blockers(task_id)) {
      const row = rows.get(blocker);
      if (row?.ready || row?.blocked) open_blocker_count++;
    }
    rows.set(task_id, {
      task_id,
      ...dependencyState(graph, task_id),
      open_blocker_count,
      remaining_energy: remainingEnergy(graph, task_id),
    });
  }
  return rows;
}

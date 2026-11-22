import type { Instant, Task } from "@todo/domain";
import type { readTaskNeighborhood } from "../projection/task-neighborhood.ts";
import { advanceTask } from "./task-version.ts";

export function incidentRemoval(
  { edges, tasks }: ReturnType<typeof readTaskNeighborhood>,
  task: Task,
  time: Instant,
) {
  const dependents = new Set(
    edges
      .filter((edge) => edge.blocker_id === task.id)
      .map((edge) => edge.dependent_id),
  );
  const neighbors = tasks
    .filter(({ id }) => dependents.has(id))
    .sort(({ id: a }, { id: b }) => (a < b ? -1 : a > b ? 1 : 0))
    .map((before) => ({ before, after: advanceTask(before, time) }));
  return {
    edges,
    neighbors,
    versions: neighbors.map(({ before, after }) => ({
      id: before.id,
      from_version: before.version,
      to_version: after.version,
      updated_at: time,
    })),
  };
}

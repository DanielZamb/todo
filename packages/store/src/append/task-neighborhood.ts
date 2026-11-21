import type { DependencyEdge, Task, TaskId } from "@todo/domain";
import { readIncidentDependencies } from "../projection/dependencies.ts";
import { readVisibleTask } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

export function readTaskNeighborhood(reader: ReadLease, task: Task) {
  const neighbors = new Map<TaskId, Task | null>();
  const edges: DependencyEdge[] = [];
  for (const edge of readIncidentDependencies(
    reader,
    task.profile_id,
    task.id,
  )) {
    const id =
      edge.dependent_id === task.id ? edge.blocker_id : edge.dependent_id;
    if (!neighbors.has(id)) {
      neighbors.set(id, readVisibleTask(reader, task.profile_id, id));
    }
    if (neighbors.get(id)) edges.push(edge);
  }
  return {
    edges,
    tasks: [...neighbors.values()].filter((neighbor) => neighbor !== null),
  };
}

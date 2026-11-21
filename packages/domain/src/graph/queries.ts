import type { TaskId } from "../entities/ids.ts";
import { dependencyOrder } from "./dependency-order.ts";
import { unresolved } from "./status.ts";
import type { TaskGraph } from "./task-graph.ts";
import { walk } from "./traversal.ts";

export type RemainingEnergy = {
  readonly energy: number;
  readonly unweighted: number;
};

export function reachable(
  graph: TaskGraph,
  id: TaskId,
  direction: "upstream" | "downstream",
): ReadonlySet<TaskId> {
  const found = walk(id, (id) =>
    direction === "upstream" ? graph.blockers(id) : graph.dependents(id),
  );
  found.delete(id);
  return found;
}

export function dependencyState(graph: TaskGraph, id: TaskId) {
  const task = graph.task(id);
  if (!task || !unresolved(task)) return { ready: false, blocked: false };
  const blocked = graph.blockers(id).some((id) => {
    const blocker = graph.task(id);
    return blocker !== undefined && unresolved(blocker);
  });
  return { ready: !blocked, blocked };
}

function remainingTasks(graph: TaskGraph, id: TaskId): ReadonlySet<TaskId> {
  const task = graph.task(id);
  if (!task || !unresolved(task)) return new Set();
  return walk(id, (id) =>
    graph.blockers(id).filter((blocker) => {
      const task = graph.task(blocker);
      return task !== undefined && unresolved(task);
    }),
  );
}

export function remainingEnergy(graph: TaskGraph, id: TaskId): RemainingEnergy {
  let energy = 0;
  let unweighted = 0;
  for (const remaining of remainingTasks(graph, id)) {
    const weight = graph.task(remaining)?.energy ?? null;
    if (weight === null) unweighted++;
    else energy += weight;
  }
  return { energy, unweighted };
}

export function lightestNext(graph: TaskGraph, id: TaskId): readonly TaskId[] {
  const remaining = remainingTasks(graph, id);
  return dependencyOrder(graph)
    .filter(
      (candidate) =>
        remaining.has(candidate) && dependencyState(graph, candidate).ready,
    )
    .sort(
      (a, b) =>
        (graph.task(a)?.energy ?? Number.POSITIVE_INFINITY) -
        (graph.task(b)?.energy ?? Number.POSITIVE_INFINITY),
    );
}

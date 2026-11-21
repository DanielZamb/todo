import {
  type DependencyEdge,
  type ProfileId,
  type Task,
  TaskGraph,
  type TaskId,
  type TaskShow,
  taskShowFields,
  unresolved,
} from "@todo/domain";
import { readBlockerDependencies } from "../projection/dependencies.ts";
import { readTaskNeighborhood } from "../projection/task-neighborhood.ts";
import { readVisibleTask } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

function readShowFacts(lease: ReadLease, profile: ProfileId, id: TaskId) {
  const task = readVisibleTask(lease, profile, id);
  if (!task) return null;
  const hasDependencies =
    lease.all(
      "SELECT 1 FROM task_dependencies WHERE profile_id = ? LIMIT 1",
      profile,
    ).length > 0;
  if (!hasDependencies) return { task, graph: null };

  const incident = readTaskNeighborhood(lease, task);
  const tasks = new Map<TaskId, Task | null>([[id, task]]);
  for (const neighbor of incident.tasks) tasks.set(neighbor.id, neighbor);
  const edges = [...incident.edges];
  const visited = new Set<TaskId>([id]);
  const upstream: TaskId[] = [];

  function follow(
    candidate: Task | null | undefined,
    incoming: readonly DependencyEdge[],
  ) {
    if (!candidate || !unresolved(candidate)) return;
    for (const edge of incoming) upstream.push(edge.blocker_id);
  }

  follow(
    task,
    incident.edges.filter((edge) => edge.dependent_id === id),
  );
  for (const blocker of upstream) {
    if (visited.has(blocker)) continue;
    visited.add(blocker);
    const candidate = tasks.get(blocker);
    if (!candidate || !unresolved(candidate)) continue;
    const neighbors = readBlockerDependencies(lease, profile, blocker);
    for (const edge of neighbors) {
      if (!tasks.has(edge.blocker_id)) {
        tasks.set(
          edge.blocker_id,
          readVisibleTask(lease, profile, edge.blocker_id),
        );
      }
      if (tasks.get(edge.blocker_id)) edges.push(edge);
    }
    follow(candidate, neighbors);
  }
  return {
    task,
    graph: {
      profile_id: profile,
      tasks: [...tasks.values()].filter((task) => task !== null),
      edges,
    },
  };
}

/** Bind the Profile authorized by the server in this Read cut. */
export function readTaskShow(
  lease: ReadLease,
  profile: ProfileId,
  id: TaskId,
): TaskShow | null {
  const facts = lease.measureRead(
    {
      stage: "database",
      metadata: { operation: "tasks.show", statement: "store.read" },
    },
    () => readShowFacts(lease, profile, id),
  );
  if (facts === null) return null;
  const { task, graph } = facts;
  return lease.measureRead(
    {
      stage: "task_materialization",
      metadata: { operation: "tasks.show", statement: "store.read" },
    },
    () => (graph === null ? task : taskShowFields(task, TaskGraph.from(graph))),
  );
}

import type { TaskId } from "../entities/ids.ts";
import type { Instant } from "../entities/time.ts";
import { criticalPath } from "./critical-path.ts";
import { dependencyOrder } from "./dependency-order.ts";
import { graphMermaid } from "./mermaid.ts";
import { dependencyState, remainingEnergy } from "./queries.ts";
import { TaskGraph } from "./task-graph.ts";

export type ProfileGraphQuery = {
  /** Only this Task and what it depends on. Without it, every Task that has a Dependency. */
  readonly task?: TaskId | undefined;
  /** How many Dependencies away from `task`: 1 is its direct ones. */
  readonly depth?: number | undefined;
  /** Only the Tasks of the Critical path. */
  readonly critical?: boolean | undefined;
};

function upstream(graph: TaskGraph, task: TaskId, depth: number) {
  const found = new Set([task]);
  let level: readonly TaskId[] = [task];
  for (let steps = 0; steps < depth && level.length > 0; steps++) {
    const next = new Set(level.flatMap((id) => graph.blockers(id)));
    level = [...next].filter((id) => !found.has(id));
    for (const id of level) found.add(id);
  }
  return found;
}

const within = (graph: TaskGraph, members: ReadonlySet<TaskId>) =>
  TaskGraph.from({
    profile_id: graph.profile_id,
    tasks: graph.tasks().filter(({ id }) => members.has(id)),
    edges: graph
      .edges()
      .filter(
        ({ dependent_id, blocker_id }) =>
          members.has(dependent_id) && members.has(blocker_id),
      ),
  });

/**
 * The Dependencies of a whole Profile, or of what one Task needs, with the Critical path among them. A Task's degrees,
 * readiness and Remaining energy are the Profile's: leaving a blocker out of the view does not make a Task Ready.
 * `level` is a Task's place in the view, one more than its deepest shown blocker.
 */
export function profileGraphReport(
  graph: TaskGraph,
  generated_at: Instant,
  { task, depth, critical = false }: ProfileGraphQuery = {},
) {
  if (task !== undefined && !graph.task(task)) return null;
  const reach =
    task === undefined
      ? graph
      : within(graph, upstream(graph, task, depth ?? Number.POSITIVE_INFINITY));
  const path = criticalPath(reach);
  const chain = new Set(path.chain);
  const linked = (id: TaskId) =>
    graph.blockers(id).length + graph.dependents(id).length > 0;
  const shown = dependencyOrder(reach).filter((id) =>
    critical ? chain.has(id) : task !== undefined || linked(id),
  );
  const view = within(reach, new Set(shown));
  const tasks = shown.flatMap((id) => graph.task(id) ?? []);
  const edges = [...view.edges()].sort(
    (a, b) =>
      a.dependent_id.localeCompare(b.dependent_id) ||
      a.blocker_id.localeCompare(b.blocker_id),
  );
  const levels = new Map<TaskId, number>();
  const nodes = tasks.map((task) => {
    const level = view
      .blockers(task.id)
      .reduce((max, id) => Math.max(max, (levels.get(id) ?? 0) + 1), 0);
    levels.set(task.id, level);
    return {
      task,
      level,
      critical: chain.has(task.id),
      in_degree: graph.blockers(task.id).length,
      out_degree: graph.dependents(task.id).length,
      ...dependencyState(graph, task.id),
      remaining_energy: remainingEnergy(graph, task.id),
    };
  });
  return {
    generated_at,
    profile_id: graph.profile_id,
    task_id: task ?? null,
    depth: depth ?? null,
    critical_only: critical,
    critical_path: path,
    nodes,
    edges,
    unlinked_tasks:
      task === undefined
        ? graph.tasks().filter(({ id }) => !linked(id)).length
        : 0,
    mermaid: graphMermaid(tasks, edges).text,
  };
}
export type ProfileGraphReport = NonNullable<
  ReturnType<typeof profileGraphReport>
>;

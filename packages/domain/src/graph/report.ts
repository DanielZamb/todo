import type { TaskId } from "../entities/ids.ts";
import type { Instant } from "../entities/time.ts";
import { dependencyOrder } from "./dependency-order.ts";
import { graphMermaid } from "./mermaid.ts";
import {
  dependencyState,
  lightestNext,
  reachable,
  remainingEnergy,
} from "./queries.ts";
import type { TaskGraph } from "./task-graph.ts";
import { walk } from "./traversal.ts";

type GraphShape =
  | {
      readonly shape: "tree";
      readonly orientation: "converging" | "diverging" | "mixed";
    }
  | { readonly shape: "single" | "chain" | "dag" };

function graphShape(
  graph: TaskGraph,
  members: readonly TaskId[],
  edges: number,
): GraphShape {
  if (members.length === 1) return { shape: "single" };
  const converging = members.every((id) => graph.dependents(id).length <= 1);
  const diverging = members.every((id) => graph.blockers(id).length <= 1);
  if (converging && diverging) return { shape: "chain" };
  if (edges === members.length - 1)
    return {
      shape: "tree",
      orientation: converging
        ? "converging"
        : diverging
          ? "diverging"
          : "mixed",
    };
  return { shape: "dag" };
}

export function graphReport(
  graph: TaskGraph,
  task_id: TaskId,
  generated_at: Instant,
) {
  if (!graph.task(task_id)) return null;
  const members = walk(task_id, (id) => [
    ...graph.blockers(id),
    ...graph.dependents(id),
  ]);
  const order = dependencyOrder(graph).filter((id) => members.has(id));
  const tasks = order.flatMap((id) => graph.task(id) ?? []);
  const edges = graph
    .edges()
    .filter(({ dependent_id }) => members.has(dependent_id))
    .sort(
      (a, b) =>
        a.dependent_id.localeCompare(b.dependent_id) ||
        a.blocker_id.localeCompare(b.blocker_id),
    );
  const mermaid = graphMermaid(tasks, edges);
  const depths = new Map<TaskId, number>();
  const nodes = tasks.map((task) => {
    const mermaid_id = mermaid.ids.get(task.id);
    if (mermaid_id === undefined) throw new Error("Missing Mermaid node");
    const blockers = graph.blockers(task.id);
    const depth = blockers.reduce(
      (max, id) => Math.max(max, (depths.get(id) ?? 0) + 1),
      0,
    );
    depths.set(task.id, depth);
    return {
      mermaid_id,
      task,
      in_degree: blockers.length,
      out_degree: graph.dependents(task.id).length,
      ...dependencyState(graph, task.id),
      depth,
      remaining_energy: remainingEnergy(graph, task.id),
    };
  });
  const ancestors = reachable(graph, task_id, "upstream");
  const descendants = reachable(graph, task_id, "downstream");
  return {
    generated_at,
    profile_id: graph.profile_id,
    task_id,
    ancestors: order.filter((id) => ancestors.has(id)),
    descendants: order.filter((id) => descendants.has(id)),
    lightest_next: lightestNext(graph, task_id),
    nodes,
    edges,
    sources: nodes
      .filter(({ in_degree }) => in_degree === 0)
      .map(({ task }) => task.id),
    sinks: nodes
      .filter(({ out_degree }) => out_degree === 0)
      .map(({ task }) => task.id),
    topological_order: order,
    mermaid: mermaid.text,
    ...graphShape(graph, order, edges.length),
  };
}

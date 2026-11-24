import type { GraphReport } from "@todo/contract";
import {
  graphReport,
  type Task,
  TaskGraph,
  type TaskId,
  unresolved,
} from "@todo/domain";
import type { ProfileSnapshot } from "./profile-store.ts";

/**
 * Dependency graph view model for one root Task: the domain graph report for
 * the Task's connected component plus the heaviest open chain through the root.
 */
export type DependencyGraph = {
  readonly report: GraphReport;
  readonly chain: readonly TaskId[];
};

let indexed:
  | {
      readonly tasks: ProfileSnapshot["tasks"];
      readonly dependencies: ProfileSnapshot["dependencies"];
      readonly graph: TaskGraph;
    }
  | undefined;

function indexOf(cut: ProfileSnapshot) {
  if (indexed?.tasks === cut.tasks && indexed.dependencies === cut.dependencies)
    return indexed.graph;
  const graph = TaskGraph.from({
    profile_id: cut.profile_id,
    tasks: [...cut.tasks.values()],
    edges: [...cut.dependencies.values()],
  });
  indexed = { tasks: cut.tasks, dependencies: cut.dependencies, graph };
  return graph;
}

/**
 * Dependency graph for `root` in the current snapshot, or null when the
 * snapshot does not contain the root Task.
 */
export function dependencyGraph(
  cut: ProfileSnapshot,
  root: TaskId,
): DependencyGraph | null {
  const report = graphReport(indexOf(cut), root, cut.view_clock.now);
  return report && { report, chain: longestChain(report, root) };
}

type Graph = {
  readonly nodes: readonly { readonly task: Task }[];
  readonly edges: readonly {
    readonly blocker_id: TaskId;
    readonly dependent_id: TaskId;
  }[];
};
type Chain = { readonly ids: readonly TaskId[]; readonly weight: number };

/**
 * Heaviest open Task chain through `root` in blocker order (Energy 1-5 with
 * unweighted = 1; deterministic id sort breaks ties; root included even if closed).
 */
export function longestChain(graph: Graph, root: TaskId): readonly TaskId[] {
  const tasks = new Map(graph.nodes.map((node) => [node.task.id, node.task]));
  if (!tasks.has(root)) return [];
  const blockers = new Map<TaskId, TaskId[]>();
  const dependents = new Map<TaskId, TaskId[]>();
  const add = (index: Map<TaskId, TaskId[]>, id: TaskId, other: TaskId) => {
    const list = index.get(id);
    if (list) list.push(other);
    else index.set(id, [other]);
  };
  for (const edge of graph.edges) {
    add(blockers, edge.dependent_id, edge.blocker_id);
    add(dependents, edge.blocker_id, edge.dependent_id);
  }
  const weight = (id: TaskId) => tasks.get(id)?.energy ?? 1;
  const open = (id: TaskId) => {
    const task = tasks.get(id);
    return task !== undefined && unresolved(task);
  };
  const heaviest = (chains: readonly Chain[]): Chain =>
    chains.reduce<Chain>(
      (best, chain) =>
        chain.weight > best.weight ||
        (chain.weight === best.weight && chain.ids.join() < best.ids.join())
          ? chain
          : best,
      { ids: [], weight: 0 },
    );
  const walk = (
    next: ReadonlyMap<TaskId, readonly TaskId[]>,
    join: (rest: readonly TaskId[], id: TaskId) => readonly TaskId[],
  ) => {
    const known = new Map<TaskId, Chain>();
    const from = (id: TaskId): Chain => {
      const found = known.get(id);
      if (found) return found;
      const rest = heaviest((next.get(id) ?? []).filter(open).map(from));
      const chain = {
        ids: join(rest.ids, id),
        weight: rest.weight + weight(id),
      };
      known.set(id, chain);
      return chain;
    };
    return from;
  };
  const before = walk(blockers, (rest, id) => [...rest, id]);
  const after = walk(dependents, (rest, id) => [id, ...rest]);
  return [...before(root).ids, ...after(root).ids.slice(1)];
}

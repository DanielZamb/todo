import type { TaskId } from "../entities/ids.ts";
import { dependencyOrder } from "./dependency-order.ts";
import type { RemainingEnergy } from "./queries.ts";
import { unresolved } from "./status.ts";
import type { TaskGraph } from "./task-graph.ts";

export type CriticalPath = RemainingEnergy & {
  readonly chain: readonly TaskId[];
};

type ChainEnd = RemainingEnergy & {
  readonly id: TaskId;
  readonly rank: number;
  readonly previous: ChainEnd | undefined;
};

export function criticalPath(graph: TaskGraph): CriticalPath {
  const chains = new Map<TaskId, ChainEnd>();
  let best: ChainEnd | undefined;
  for (const [rank, id] of dependencyOrder(graph).entries()) {
    const task = graph.task(id);
    if (!task || !unresolved(task)) continue;
    let previous: ChainEnd | undefined;
    for (const blocker of graph.blockers(id)) {
      const candidate = chains.get(blocker);
      if (
        candidate &&
        (!previous ||
          candidate.energy > previous.energy ||
          (candidate.energy === previous.energy &&
            candidate.rank < previous.rank))
      )
        previous = candidate;
    }
    const end: ChainEnd = {
      id,
      rank,
      previous,
      energy: (previous?.energy ?? 0) + (task.energy ?? 0),
      unweighted: (previous?.unweighted ?? 0) + (task.energy === null ? 1 : 0),
    };
    chains.set(id, end);
    if (!best || end.energy > best.energy) best = end;
  }
  const chain: TaskId[] = [];
  for (let end = best; end; end = end.previous) chain.push(end.id);
  return {
    chain: chain.reverse(),
    energy: best?.energy ?? 0,
    unweighted: best?.unweighted ?? 0,
  };
}

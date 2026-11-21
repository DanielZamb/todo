import {
  type DependencyDecision,
  type DependencyEdge,
  type DependencyIntent,
  type DependencyWarning,
  validationExit,
} from "./dependency.ts";
import { checkDoneBlockers } from "./status.ts";
import type { TaskGraph } from "./task-graph.ts";
import { closedCycle, shortestPath } from "./traversal.ts";

const dependencyAdvice = (count: number) =>
  `This Task depends on ${count} Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.`;

export function checkDependencyChange(
  graph: TaskGraph,
  { action, dependent_id, blocker_id }: DependencyIntent,
): DependencyDecision {
  const edge: DependencyEdge = {
    profile_id: graph.profile_id,
    dependent_id,
    blocker_id,
  };
  const dependent = graph.task(dependent_id);
  const blocker = graph.task(blocker_id);
  if (!dependent || !blocker) {
    return {
      kind: "refused",
      error: {
        ...validationExit,
        code: "dependency_profile_mismatch",
        message:
          "Choose two visible Tasks in the same Profile. Move drops Dependencies; copy creates none.",
        details: edge,
      },
    };
  }
  const direct = graph.blockers(dependent_id);
  const exists = direct.includes(blocker_id);
  if ((action === "add") === exists) return { kind: "unchanged", warnings: [] };
  if (action === "remove") return { kind: "removed", edge, warnings: [] };

  const upstream = (id: typeof dependent_id) => graph.blockers(id);
  const cycle = shortestPath(blocker_id, dependent_id, upstream);
  if (cycle) {
    return {
      kind: "refused",
      error: {
        ...validationExit,
        code: "dependency_cycle",
        message: "Remove a Dependency in this loop, then try again.",
        details: { dependent_id, blocker_id, path: closedCycle(cycle) },
      },
    };
  }
  const count = direct.length + 1;
  if (count > 13) {
    return {
      kind: "refused",
      error: {
        ...validationExit,
        code: "too_many_dependencies",
        message: dependencyAdvice(count),
        details: { dependent_id, count, limit: 13 },
      },
    };
  }
  const blocked = checkDoneBlockers(
    graph,
    dependent,
    [...direct, blocker_id].sort(),
  );
  if (blocked) return { kind: "refused", error: blocked };
  const warnings: DependencyWarning[] = [];
  const redundant = shortestPath(dependent_id, blocker_id, upstream);
  if (redundant && redundant.length >= 3) {
    warnings.push({
      code: "redundant_dependency",
      message:
        "This Dependency is already implied by this path. The direct Dependency is kept.",
      dependent_id,
      blocker_id,
      path: redundant.reverse(),
    });
  }
  if (count > 8) {
    warnings.push({
      code: "many_dependencies",
      dependent_id,
      count,
      message: dependencyAdvice(count),
    });
  }
  return { kind: "added", edge, warnings };
}

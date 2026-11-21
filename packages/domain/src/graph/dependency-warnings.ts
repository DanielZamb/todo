import type { DependencyEdge, DependencyWarning } from "./dependency.ts";
import type { TaskGraph } from "./task-graph.ts";
import { shortestPath } from "./traversal.ts";

export const dependencyAdvice = (count: number) =>
  `This Task depends on ${count} Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.`;

export function dependencyWarnings(
  graph: TaskGraph,
  { dependent_id, blocker_id }: DependencyEdge,
  count: number,
): DependencyWarning[] {
  const redundant = shortestPath(dependent_id, blocker_id, (id) => {
    const upstream = graph.blockers(id);
    return id === dependent_id
      ? upstream.filter((id) => id !== blocker_id)
      : upstream;
  });
  const warnings: DependencyWarning[] = [];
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
  return warnings;
}

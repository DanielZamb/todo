import {
  type DependencyEdge,
  type DependencyRefusal,
  type DependencyWarning,
  dependencyWarnings,
  type Instant,
  type Task,
  TaskGraph,
  type TaskId,
} from "@todo/domain";
import { readDependencies } from "../projection/dependencies.ts";
import { readProfileTasks } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

type InitialDependencies =
  | {
      readonly kind: "accepted";
      readonly edges: readonly DependencyEdge[];
      readonly warnings: readonly DependencyWarning[];
    }
  | {
      readonly kind: "refused";
      readonly reason: DependencyRefusal["code"];
      readonly witness: DependencyRefusal & { readonly generated_at: Instant };
    };

export function resolveInitialDependencies(
  reader: ReadLease,
  task: Task,
  ids: readonly TaskId[],
): InitialDependencies {
  const profile = task.profile_id;
  let graph = TaskGraph.from({
    profile_id: profile,
    tasks: readProfileTasks(reader, profile),
    edges: readDependencies(reader, profile),
  }).withTask(task);
  const edges: DependencyEdge[] = [];
  for (const blocker_id of ids) {
    const decision = graph.changeDependency({
      action: "add",
      dependent_id: task.id,
      blocker_id,
    });
    if (decision.kind === "refused")
      return {
        kind: "refused",
        reason: decision.error.code,
        witness: { ...decision.error, generated_at: task.created_at },
      };
    if (decision.kind === "added") edges.push(decision.edge);
    graph = decision.graph;
  }
  const count = graph.blockers(task.id).length;
  const warnings = edges.flatMap((edge, index) =>
    dependencyWarnings(graph, edge, count).filter(
      (warning) => warning.code !== "many_dependencies" || index === 0,
    ),
  );
  return { kind: "accepted", edges, warnings };
}

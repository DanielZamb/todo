import type { TaskId } from "../entities/ids.ts";
import type { Task } from "../entities/task.ts";
import { type TaskStatusRefusal, validationExit } from "./dependency.ts";
import type { TaskGraph } from "./task-graph.ts";

export const unresolved = (task: Task) =>
  task.status === "open" || task.status === "snoozed";

export function checkDoneBlockers(
  graph: TaskGraph,
  task: Task,
  ids: readonly TaskId[],
): Extract<TaskStatusRefusal, { code: "blocked" }> | null {
  if (task.status !== "done") return null;
  const blockers = ids.flatMap((id) => {
    const blocker = graph.task(id);
    return blocker && unresolved(blocker) ? [blocker] : [];
  });
  if (blockers.length === 0) return null;
  return {
    ...validationExit,
    code: "blocked",
    message:
      "Finish or cancel these Dependencies first. Choose a resolved Dependency for a done Task.",
    details: { task_id: task.id, blockers },
  };
}

export function checkReopenedDependents(
  graph: TaskGraph,
  before: Task,
  task: Task,
): Extract<TaskStatusRefusal, { code: "blocks_done_task" }> | null {
  if (!unresolved(task) || unresolved(before)) return null;
  const doneDependents = graph
    .dependents(task.id)
    .flatMap((id) => {
      const dependent = graph.task(id);
      return dependent?.status === "done" ? [dependent] : [];
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  const first = doneDependents[0];
  return first
    ? {
        ...validationExit,
        code: "blocks_done_task",
        message: `Create a follow-up with todo add "<title>" --depends-on ${first.id} instead.`,
        details: {
          task_id: task.id,
          done_dependents: doneDependents,
          follow_up_depends_on: first.id,
        },
      }
    : null;
}

/** Check a proposed Status against the current visible Tasks and direct Dependencies. */
export function checkTaskStatusChange(
  graph: TaskGraph,
  task: Task,
): TaskStatusRefusal | null {
  const before = graph.task(task.id);
  if (
    !before ||
    task.profile_id !== graph.profile_id ||
    task.deleted_at !== null
  ) {
    return null;
  }
  return (
    checkDoneBlockers(graph, task, graph.blockers(task.id)) ??
    checkReopenedDependents(graph, before, task)
  );
}

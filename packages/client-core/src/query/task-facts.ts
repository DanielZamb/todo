import {
  enrichTaskListRows,
  type Task,
  TaskGraph,
  type TaskShow,
} from "@todo/domain";
import type { ProfileSnapshot } from "../profile-store.ts";

/**
 * A Task of a Read cut as a List row carries it. The graph facts (depends_on,
 * blocks, ready, blocked, remaining_energy) come from the same domain rule the
 * List uses, so they appear once the Profile has a Dependency and not before.
 */
export function taskWithGraphFacts(cut: ProfileSnapshot, task: Task): TaskShow {
  if (!cut.tasks.has(task.id)) return task;
  const graph = TaskGraph.from({
    profile_id: cut.profile_id,
    tasks: [...cut.tasks.values()],
    edges: [...cut.dependencies.values()],
  });
  const [row] = enrichTaskListRows([task], {
    graph,
    edgeCount: cut.dependencies.size,
    order: "id",
  });
  return row ?? task;
}

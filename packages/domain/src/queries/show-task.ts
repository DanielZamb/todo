import type { TaskId } from "../entities/ids.ts";
import type { Task } from "../entities/task.ts";
import {
  dependencyState,
  type RemainingEnergy,
  remainingEnergy,
} from "../graph/queries.ts";
import type { TaskGraph } from "../graph/task-graph.ts";

type ShowGraphFields = {
  readonly depends_on: readonly TaskId[];
  readonly blocks: readonly TaskId[];
  readonly ready: boolean;
  readonly blocked: boolean;
  readonly remaining_energy: RemainingEnergy;
};

export type TaskShow = Task &
  (ShowGraphFields | { readonly [K in keyof ShowGraphFields]?: never });

/** The server binds the authorized Profile and Read cut before invoking Show. */
export type TaskShowRead = (id: TaskId) => TaskShow | null;

export function showTask(id: TaskId, read: TaskShowRead): TaskShow | null {
  return read(id);
}

export function taskShowFields(task: Task, graph: TaskGraph): TaskShow {
  return {
    ...task,
    depends_on: graph.blockers(task.id),
    blocks: graph.dependents(task.id),
    ...dependencyState(graph, task.id),
    remaining_energy: remainingEnergy(graph, task.id),
  };
}

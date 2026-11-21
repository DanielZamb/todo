import type { ProfileId } from "../entities/ids.ts";
import type { Project } from "../entities/project.ts";
import type { Tag } from "../entities/tag.ts";
import type { Task } from "../entities/task.ts";
import type { DependencyEdge } from "../graph/dependency.ts";
import { dependencyOrder } from "../graph/dependency-order.ts";
import { remainingEnergy } from "../graph/queries.ts";
import { TaskGraph } from "../graph/task-graph.ts";
import { compareCatalogTasks } from "../task-order/default-order.ts";
import type { TaskFilter } from "../task-query/filter/ast.ts";
import {
  filterListView,
  filterTaskCandidates,
  type ListViewFilter,
  type TaskFilterClock,
} from "../task-query/filter/evaluate.ts";
import {
  type SearchMatch,
  type TaskSearchExecution,
  taskSearchExecution,
} from "../task-query/search/match-task.ts";
import { SearchTooBroad } from "../task-query/search/work.ts";
import { searchTaskRows } from "./search-task-rows.ts";
import { type TaskShow, taskShowFields } from "./show-task.ts";

export type TaskListRequest = {
  readonly order: "id" | "planning" | "topo" | "lightest";
  readonly filter?: TaskFilter;
  readonly text?: string;
  readonly view?: ListViewFilter;
};

export type TaskListRow = TaskShow & {
  readonly search_matches?: readonly SearchMatch[];
};

export type TaskListResult =
  | { readonly ok: true; readonly tasks: readonly TaskListRow[] }
  | { readonly ok: false; readonly error: SearchTooBroad };

/** The server binds one authorized Profile and Read cut to the capability. */
export type TaskListRead = (
  request: TaskListRequest,
  clock: TaskFilterClock,
) => TaskListResult;

export function listTasks(
  request: TaskListRequest,
  clock: TaskFilterClock,
  read: TaskListRead,
): TaskListResult {
  return read(request, clock);
}

export type TaskListFacts = {
  readonly profile_id: ProfileId;
  /** Full Profile ordered by SQLite BINARY id for the legacy HTTP default. */
  readonly tasksById: readonly Task[];
  readonly edges: readonly DependencyEdge[];
  readonly projects: readonly Project[];
  readonly tags: readonly Tag[];
};

export type TaskListPhase = "graph" | "search_evaluation";
type ListOptions = {
  readonly measure?: <A>(phase: TaskListPhase, run: () => A) => A;
  readonly search?: TaskSearchExecution;
};

function orderedIds(graph: TaskGraph, order: TaskListRequest["order"]) {
  switch (order) {
    case "id":
      return graph.tasks().map(({ id }) => id);
    case "planning":
      return [...graph.tasks()].sort(compareCatalogTasks).map(({ id }) => id);
    case "topo":
      return dependencyOrder(graph);
    case "lightest":
      return dependencyOrder(
        graph,
        new Map(
          graph.tasks().map(({ id }) => [id, remainingEnergy(graph, id)]),
        ),
      );
  }
}

/** Enrich the ordered List candidates using the full authorized cut's graph and edge count. */
export function enrichTaskListRows(
  candidates: readonly Task[],
  {
    graph,
    edgeCount,
    order,
    filter,
  }: Pick<TaskListRequest, "order" | "filter"> & {
    readonly graph: TaskGraph;
    readonly edgeCount: number;
  },
): readonly TaskShow[] {
  const enrich =
    edgeCount > 0 ||
    order === "topo" ||
    order === "lightest" ||
    (filter?.predicates.some(
      ({ kind }) => kind === "Ready" || kind === "Blocked",
    ) ??
      false);
  return enrich
    ? candidates.map((task) => taskShowFields(task, graph))
    : candidates;
}

export function evaluateTaskList(
  facts: TaskListFacts,
  request: TaskListRequest,
  clock: TaskFilterClock,
  { measure = (_phase, run) => run(), search }: ListOptions = {},
): TaskListResult {
  const { profile_id, tasksById, edges, projects, tags } = facts;
  const { order, filter, text, view } = request;
  const candidates = measure("graph", () => {
    const graph = TaskGraph.from({ profile_id, tasks: tasksById, edges });
    const candidates = filterTaskCandidates({
      read: { graph, projects, tags },
      clock,
      ...(filter === undefined ? {} : { filter }),
      orderedTaskIds: orderedIds(graph, order),
    });
    return enrichTaskListRows(candidates, {
      ...request,
      graph,
      edgeCount: edges.length,
    });
  });

  let matches: readonly TaskListRow[] = candidates;
  if (text !== undefined) {
    try {
      matches = measure("search_evaluation", () =>
        searchTaskRows(candidates, text, search ?? taskSearchExecution()),
      );
    } catch (error) {
      if (error instanceof SearchTooBroad) return { ok: false, error };
      throw error;
    }
  }
  return { ok: true, tasks: filterListView(matches, view ?? {}, clock) };
}

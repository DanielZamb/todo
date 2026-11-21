import type {
  CatalogChanged,
  CatalogTask,
  CatalogViewName,
} from "@todo/contract";
import {
  compareCatalogTasks,
  compareNames,
  dependencyOrder,
  filterTaskCandidates,
  searchTaskRows,
  TaskGraph,
  type TaskId,
  type TaskListRequest,
  type TaskSearchExecution,
} from "@todo/domain";
import { deriveCatalog } from "./catalog.ts";
import type { ProfileFacts } from "./derive.ts";
import { deriveGraphRows } from "./graph-rows.ts";

type Select = {
  readonly view: CatalogViewName;
  readonly tasks: "all" | "matching";
  readonly day: CatalogChanged["day"];
  readonly request: TaskListRequest;
};
type Phase = "graph" | "projection" | "search_evaluation";

export function selectCatalog(
  facts: ProfileFacts,
  { view, tasks, day, request }: Select,
  options: {
    readonly search: TaskSearchExecution;
    readonly measure: <A>(phase: Phase, run: () => A) => A;
  },
): Pick<CatalogChanged, "projects" | "tags" | "counts" | "view" | "tasks"> {
  const { profile, projects, tags, dependencies } = facts;
  const { filter, order, text } = request;
  const { graph, rows, ordered, sorted } = options.measure("graph", () => {
    const graph = TaskGraph.from({
      profile_id: profile.id,
      tasks: facts.tasks,
      edges: dependencies,
    });
    const sorted = [...graph.tasks()].sort(compareCatalogTasks);
    const enrich =
      dependencies.length > 0 ||
      order === "topo" ||
      order === "lightest" ||
      filter?.predicates.some(
        ({ kind }) => kind === "Ready" || kind === "Blocked",
      );
    const topo = enrich ? dependencyOrder(graph) : [];
    const rows = deriveGraphRows(graph, topo);
    const ordered =
      order === "lightest"
        ? dependencyOrder(
            graph,
            new Map([...rows].map(([id, row]) => [id, row.remaining_energy])),
          )
        : order === "topo"
          ? topo
          : sorted.map(({ id }) => id);
    return { graph, rows, ordered, sorted };
  });
  const { catalog, candidates } = options.measure("projection", () => {
    const catalog = deriveCatalog({
      profile,
      projects,
      tags,
      tasks: sorted,
      day,
    });
    const member = new Set(
      catalog.views[view].flatMap((group) => group.task_ids),
    );
    const candidates = filterTaskCandidates({
      read: { graph, projects, tags },
      clock: { day },
      ...(filter === undefined ? {} : { filter }),
      orderedTaskIds: ordered.filter((id) => member.has(id)),
    });
    return { catalog, candidates };
  });
  const matching =
    text === undefined
      ? candidates
      : options.measure("search_evaluation", () =>
          searchTaskRows(candidates, text, options.search),
        );
  return options.measure("projection", () => {
    const matches = new Map<TaskId, CatalogTask>(
      matching.map((task) => [task.id, task]),
    );
    const groups: CatalogChanged["view"]["groups"] =
      view === "all" && (order === "topo" || order === "lightest")
        ? [
            {
              name: order === "topo" ? "Dependency order" : "Lightest first",
              task_ids: matching.map(({ id }) => id),
            },
          ]
        : catalog.views[view].map((group) => ({
            name: group.name,
            task_ids: group.task_ids.filter((id) => matches.has(id)),
          }));
    const tagNames = new Map(tags.map(({ id, name }) => [id, name]));
    const tagKey = (id: (typeof tags)[number]["id"]) => ({
      id,
      name: tagNames.get(id) ?? id,
    });
    const present = (task: CatalogTask): CatalogTask => {
      const row = rows.get(task.id);
      return {
        ...task,
        tags: [...task.tags].sort((a, b) => compareNames(tagKey(a), tagKey(b))),
        ...(row === undefined
          ? {}
          : {
              depends_on: graph.blockers(task.id),
              blocks: graph.dependents(task.id),
              ready: row.ready,
              blocked: row.blocked,
              remaining_energy: row.remaining_energy,
              open_blocker_count: row.open_blocker_count,
            }),
      };
    };
    const selected =
      tasks === "matching"
        ? groups.flatMap(({ task_ids }) =>
            task_ids.flatMap((id) => {
              const row = matches.get(id);
              return row === undefined ? [] : [row];
            }),
          )
        : sorted.map((task) => matches.get(task.id) ?? task);
    return {
      projects: catalog.projects,
      tags: catalog.tags,
      counts: catalog.counts,
      view: { name: view, groups },
      tasks: selected.map(present),
    };
  });
}

import type { Bootstrap, SeriesRule, ViewClock } from "@todo/contract";
import {
  compareCatalogTasks,
  type DependencyEdge,
  dependencyOrder,
  type Profile,
  type Project,
  type Tag,
  type Task,
  TaskGraph,
} from "@todo/domain";
import { deriveCatalog } from "./catalog.ts";
import { deriveGraphRows } from "./graph-rows.ts";
import { visibleSeries } from "./visible-series.ts";

export type CatalogFacts = {
  readonly profile: Profile;
  readonly tasks: readonly Task[];
  readonly projects: readonly Project[];
  readonly tags: readonly Tag[];
  readonly dependencies: readonly DependencyEdge[];
};
export type ProfileFacts = CatalogFacts & {
  readonly series: readonly SeriesRule[];
};

export type ProfileCut = ProfileFacts & { readonly view_clock: ViewClock };

export type ProfileProjection = Pick<
  Bootstrap,
  "profile_id" | "view_clock" | "tasks" | "dependencies" | "graph" | "catalog"
> & { readonly series: readonly SeriesRule[] };

/**
 * Derive the full view from complete facts at one authorized cut.
 * The caller supplies the Planning day in view_clock and can replace that clock at the same cut.
 */
export function deriveProfile(cut: ProfileCut): ProfileProjection {
  const { profile, view_clock } = cut;
  const graph = TaskGraph.from({
    profile_id: profile.id,
    tasks: cut.tasks,
    edges: cut.dependencies,
  });
  const dependency_order = dependencyOrder(graph);
  const rows = deriveGraphRows(graph, dependency_order);
  const tasks = [...graph.tasks()].sort(compareCatalogTasks);
  const catalog = deriveCatalog({
    profile,
    projects: cut.projects,
    tags: cut.tags,
    tasks,
    day: view_clock.day,
  });
  const remaining = new Map(
    [...rows].map(([id, row]) => [id, row.remaining_energy]),
  );
  return {
    profile_id: profile.id,
    view_clock,
    tasks,
    series: visibleSeries(profile.id, tasks, cut.series),
    dependencies: graph.edges(),
    graph: [...rows.values()],
    catalog: {
      ...catalog,
      dependency_order,
      lightest_first: dependencyOrder(graph, remaining),
    },
  };
}

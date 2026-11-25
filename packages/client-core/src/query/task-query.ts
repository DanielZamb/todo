import {
  compareCatalogTasks,
  enrichTaskListRows,
  filterCatalogCandidates,
  filterCatalogGroups,
  filterListView,
  filterTaskCandidates,
  SearchTooBroad,
  type Task,
  TaskGraph,
  type TaskId,
  taskSearchExecution,
} from "@todo/domain";
import { operationLifetime } from "../cancellation.ts";
import { runtimeFailure } from "../failures.ts";
import { observeAsync, type SpanObserver, startSpan } from "../observation.ts";
import type { ProfileSnapshot } from "../profile-store.ts";
import { nextQueryTurn } from "./checkpoint.ts";
import { createPreparedFields } from "./prepared-fields.ts";
import { parseQueryInput } from "./query-input.ts";
import { searchRows } from "./search-rows.ts";
import type {
  TaskQuery,
  TaskQueryOptions,
  TaskQueryResult,
  TaskQueryRow,
} from "./types.ts";

const staleCut = () =>
  runtimeFailure("stale_scope", "The Todo Profile cut changed.");

function binaryIdOrder(ids: Iterable<TaskId>): readonly TaskId[] {
  const encoder = new TextEncoder();
  return Array.from(ids, (id) => ({ id, bytes: encoder.encode(id) }))
    .sort((left, right) => {
      for (const [index, byte] of left.bytes.entries()) {
        const other = right.bytes[index];
        if (other === undefined) return 1;
        if (byte !== other) return byte - other;
      }
      return left.bytes.length - right.bytes.length;
    })
    .map(({ id }) => id);
}

function orderedIdsFor(
  cut: ProfileSnapshot,
  index: CutIndex,
  order: NonNullable<TaskQuery["order"]>,
) {
  switch (order) {
    case "id": {
      if (index.binaryIds === undefined) {
        index.binaryIds = binaryIdOrder(cut.tasks.keys());
      }
      return index.binaryIds;
    }
    case "planning": {
      if (index.planningIds === undefined) {
        index.planningIds = [...cut.tasks.values()]
          .sort(compareCatalogTasks)
          .map(({ id }) => id);
      }
      return index.planningIds;
    }
    case "topo":
      return cut.catalog.dependency_order;
    case "lightest":
      return cut.catalog.lightest_first;
  }
}

type CutIndex = {
  readonly cut: ProfileSnapshot;
  readonly graph: TaskGraph;
  planningIds?: readonly TaskId[];
  binaryIds?: readonly TaskId[];
};

export function createTaskQueries(observe: SpanObserver | undefined) {
  const prepared = createPreparedFields();
  let current: ProfileSnapshot | null = null;
  const activeByLane = new Map<string, ReturnType<typeof operationLifetime>>();
  let indexed: CutIndex | undefined;

  function indexFor(cut: ProfileSnapshot): CutIndex {
    if (
      indexed?.cut.tasks === cut.tasks &&
      indexed.cut.dependencies === cut.dependencies
    )
      return indexed;
    const graph = TaskGraph.from({
      profile_id: cut.profile_id,
      tasks: [...cut.tasks.values()],
      edges: [...cut.dependencies.values()],
    });
    const next: CutIndex = {
      cut,
      graph,
      ...(indexed?.cut.tasks === cut.tasks
        ? {
            planningIds: indexed.planningIds,
            binaryIds: indexed.binaryIds,
          }
        : {}),
    };
    indexed = next;
    return next;
  }

  async function evaluate(
    cut: ProfileSnapshot,
    query: TaskQuery,
    { signal, trace }: TaskQueryOptions & { signal: AbortSignal },
  ): Promise<TaskQueryResult> {
    const { cursor, catalog, view_clock: clock } = cut;
    const parsed = parseQueryInput(query);
    if (parsed.kind === "invalid_filter") return { ...parsed, cursor };
    const { filter, text, typedWords } = parsed;
    const context = {
      cursor,
      typedWords,
      ...(text === undefined ? {} : { text }),
    };
    const { view } = query;
    const order = query.order ?? (view.kind === "list" ? "id" : "planning");
    const finishGraph = startSpan(observe, trace, "graph", signal);
    const input = (() => {
      const cutIndex = indexFor(cut);
      const ids = orderedIdsFor(cut, cutIndex, order);
      finishGraph("completed");
      return {
        read: {
          graph: cutIndex.graph,
          projects: catalog.projects,
          tags: catalog.tags,
        },
        clock,
        filter,
        orderedTaskIds: ids,
      };
    })();
    const finishFilter = startSpan(observe, trace, "domain", signal);
    const selection =
      view.kind === "catalog"
        ? filterCatalogCandidates({
            ...input,
            groups: catalog.views[view.name],
          })
        : { candidates: filterTaskCandidates(input), groups: [] };
    finishFilter("completed", { rows: selection.candidates.length });
    const tasks =
      view.kind === "list"
        ? enrichTaskListRows(selection.candidates, {
            graph: input.read.graph,
            edgeCount: cut.dependencies.size,
            order,
            filter,
          })
        : selection.candidates;
    let matches: readonly TaskQueryRow[] = tasks;
    if (text !== undefined) {
      const execution = taskSearchExecution();
      const finish = startSpan(observe, trace, "search_evaluation", signal);
      let outcome: "completed" | "refused" | "failed" = "failed";
      try {
        matches = await searchRows({
          tasks,
          text,
          prepared,
          execution,
          signal,
        });
        outcome = "completed";
      } catch (error) {
        if (!(error instanceof SearchTooBroad)) throw error;
        outcome = "refused";
        return { kind: "too_broad", ...context, error };
      } finally {
        finish(outcome, { work_units: execution.work.units });
      }
    }
    if (view.kind === "list")
      return {
        kind: "list",
        ...context,
        tasks: filterListView(matches, view.flags ?? {}, clock),
      };

    const byId = new Map(matches.map((task) => [task.id, task]));
    const groups =
      view.name === "all" && (order === "topo" || order === "lightest")
        ? [
            {
              name:
                order === "topo"
                  ? ("Dependency order" as const)
                  : ("Lightest first" as const),
              task_ids: matches.map(({ id }) => id),
            },
          ]
        : filterCatalogGroups(selection.groups, new Set(byId.keys()));
    return {
      kind: "catalog",
      ...context,
      groups,
      counts: catalog.counts,
      tasks: groups.flatMap(({ task_ids }) =>
        task_ids.flatMap((id) => byId.get(id) ?? []),
      ),
    };
  }

  return {
    suspend() {
      current = null;
      for (const lifetime of activeByLane.values()) lifetime.close();
      activeByLane.clear();
    },
    clear() {
      prepared.clear();
      indexed = undefined;
    },
    async prepare(
      tasks: readonly Task[],
      removed: readonly TaskId[],
      options: {
        readonly signal: AbortSignal;
        readonly trace?: TaskQueryOptions["trace"];
      },
    ) {
      if (tasks.length === 0 && removed.length === 0) return;
      const finish = startSpan(
        observe,
        options.trace,
        "search_preparation",
        options.signal,
      );
      prepared.discard(removed);
      await observeAsync(() => prepared.prepare(tasks, options.signal), finish);
    },
    setCut(cut: ProfileSnapshot) {
      if (
        indexed &&
        (indexed.cut.tasks !== cut.tasks ||
          indexed.cut.dependencies !== cut.dependencies)
      )
        indexed = undefined;
      current = cut;
    },
    async queryTasks(query: TaskQuery, options: TaskQueryOptions = {}) {
      const cut = current;
      if (cut === null) throw staleCut();
      const lane = options.lane ?? "default";
      activeByLane.get(lane)?.close();
      const lifetime = operationLifetime(undefined, options.signal);
      activeByLane.set(lane, lifetime);
      try {
        await nextQueryTurn(lifetime.signal);
        const result = await evaluate(cut, query, {
          ...options,
          signal: lifetime.signal,
        });
        if (cut !== current) throw staleCut();
        if (activeByLane.get(lane) !== lifetime || lifetime.signal.aborted)
          throw runtimeFailure(
            "cancelled",
            "The Todo Task query was cancelled.",
          );
        options.publish?.(result);
        return result;
      } catch (error) {
        if (cut !== current) throw staleCut();
        throw error;
      } finally {
        if (activeByLane.get(lane) === lifetime) activeByLane.delete(lane);
        lifetime.close();
      }
    },
  };
}

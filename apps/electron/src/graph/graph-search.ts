import {
  type DependencyGraph,
  type GraphTaskSearchResult,
  searchGraphTasks,
  type TaskQueryRow,
} from "@todo/client-core";
import type { Task } from "../tasks/commands.ts";
import type { PanelList } from "./graph-presentation.ts";

type Id = Task["id"];
type Report = DependencyGraph["report"];

export const GRAPH_SEARCH_THRESHOLD = 10;
export const GRAPH_SEARCH_EMPTY = "No matching Tasks";
export const GRAPH_LIST_EMPTY = "None";

export const shouldShowGraphSearch = (drawnCount: number): boolean =>
  drawnCount > GRAPH_SEARCH_THRESHOLD;

export function evaluateGraphSearch(
  nodes: Report["nodes"],
  drawnCount: number,
  query: string,
  options?: { readonly workLimit?: number },
): GraphTaskSearchResult {
  if (!shouldShowGraphSearch(drawnCount)) {
    return { kind: "matches", query, active: false, matchesById: new Map() };
  }
  return searchGraphTasks(nodes, query, options);
}

export const isGraphSearchActive = (result: GraphTaskSearchResult): boolean =>
  result.kind === "matches" && result.active;

export function filterGraphTaskIds(
  ids: readonly Id[],
  result: GraphTaskSearchResult,
): readonly Id[] {
  if (!isGraphSearchActive(result) || result.kind !== "matches") {
    return ids;
  }
  return ids.filter((id) => result.matchesById.has(id));
}

export type FilteredPanelList = PanelList & { readonly originalCount: number };

export function filterGraphPanelLists(
  lists: readonly PanelList[],
  result: GraphTaskSearchResult,
): readonly FilteredPanelList[] {
  return lists.map((list) => ({
    ...list,
    originalCount: list.ids.length,
    ids: filterGraphTaskIds(list.ids, result),
  }));
}

export function graphListEmptyMessage(
  originalCount: number,
  filteredCount: number,
  searchActive: boolean,
): string | undefined {
  if (filteredCount > 0) return undefined;
  return searchActive && originalCount > 0
    ? GRAPH_SEARCH_EMPTY
    : GRAPH_LIST_EMPTY;
}

export function matchesForGraphTask(
  result: GraphTaskSearchResult,
  id: Id,
): TaskQueryRow["search_matches"] {
  if (result.kind !== "matches" || !result.active) return undefined;
  const matches = result.matchesById.get(id);
  return matches && matches.length > 0 ? matches : undefined;
}

export function handleGraphSearchKeyDown(
  event: {
    readonly key: string;
    preventDefault(): void;
    stopPropagation(): void;
  },
  searchQuery: string,
  setSearchQuery: (next: string) => void,
): boolean {
  if (event.key !== "Escape" || searchQuery.length === 0) return false;
  event.preventDefault();
  event.stopPropagation();
  setSearchQuery("");
  return true;
}

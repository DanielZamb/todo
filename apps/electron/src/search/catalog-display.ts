import type { TaskQuery } from "@todo/client-core";
import type { CatalogSearchResult } from "./use-search-results.ts";

type Groups = CatalogSearchResult["groups"];
const utf8 = new TextEncoder();
const sortedCatalogGroups = new WeakMap<Groups, Groups>();

function compareBytes(left: Uint8Array, right: Uint8Array) {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
}

function compareUtf8Ids(left: string, right: string) {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index++) {
    const a = left.charCodeAt(index);
    const b = right.charCodeAt(index);
    if (a === b) continue;
    if (a < 0x80 && b < 0x80) return a - b;
    return compareBytes(utf8.encode(left), utf8.encode(right));
  }
  return left.length - right.length;
}

export function displayCatalogGroups(groups: Groups, query: TaskQuery): Groups {
  if (
    query.view.kind !== "catalog" ||
    query.view.name !== "all" ||
    query.order !== "planning" ||
    query.input !== undefined ||
    query.filter?.predicates.length
  )
    return groups;

  const cached = sortedCatalogGroups.get(groups);
  if (cached !== undefined) return cached;

  // Stock Electron grouped the public Task list without changing its ID order.
  const sorted = groups.map((group) => ({
    ...group,
    task_ids: [...group.task_ids].sort(compareUtf8Ids),
  }));
  sortedCatalogGroups.set(groups, sorted);
  return sorted;
}

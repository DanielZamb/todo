import type { TaskQuery } from "@todo/client-core";
import type { CatalogSearchResult } from "./use-search-results.ts";

type Groups = CatalogSearchResult["groups"];
const utf8 = new TextEncoder();

function compareBytes(left: Uint8Array, right: Uint8Array) {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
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

  // Stock Electron grouped the public Task list without changing its ID order.
  return groups.map((group) => ({
    ...group,
    task_ids: group.task_ids
      .map((id) => ({ id, bytes: utf8.encode(id) }))
      .sort((left, right) => compareBytes(left.bytes, right.bytes))
      .map(({ id }) => id),
  }));
}

import type { Task } from "../entities/task.ts";
import {
  matchTaskSearch,
  type SearchMatch,
  type TaskSearchExecution,
} from "../task-query/search/match-task.ts";
import { parseTaskSearch } from "../task-query/search/parse-search.ts";

export function searchTaskRows<Row extends Pick<Task, "title" | "description">>(
  candidates: readonly Row[],
  text: string,
  execution: TaskSearchExecution,
): (Row & { readonly search_matches: readonly SearchMatch[] })[] {
  const clauses = parseTaskSearch(text);
  return candidates.flatMap((task) => {
    const result = matchTaskSearch(task, clauses, execution);
    return result.accepted ? [{ ...task, search_matches: result.matches }] : [];
  });
}

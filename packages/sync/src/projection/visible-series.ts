import type { SeriesRule } from "@todo/contract";
import {
  type ProfileId,
  type SeriesId,
  seriesIdForTask,
  type Task,
} from "@todo/domain";

export function visibleSeries(
  profile: ProfileId,
  tasks: readonly Task[],
  series: readonly SeriesRule[],
): readonly SeriesRule[] {
  if (series.length === 0) return [];
  const linked = new Set<SeriesId>();
  for (const task of tasks) {
    if (task.profile_id !== profile || task.deleted_at !== null) continue;
    const id = seriesIdForTask(task);
    if (id !== null) linked.add(id);
  }
  return series
    .filter(({ id }) => linked.has(id))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

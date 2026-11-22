import type { SeriesRule } from "@todo/contract";
import type { ProfileId } from "@todo/domain";
import type { ReplayEvent } from "@todo/domain/history";
import { seriesChanges } from "@todo/domain/history";

export function replaySeries(
  current: readonly SeriesRule[],
  profile: ProfileId,
  event: ReplayEvent,
): readonly SeriesRule[] {
  if (
    event.kind !== "TaskCreated" &&
    event.kind !== "TaskEdited" &&
    event.kind !== "TaskReverted" &&
    event.kind !== "TaskHistoryRedacted"
  )
    return current;
  const changes = seriesChanges(event);
  if (changes.length === 0) return current;
  const rules = new Map(current.map((rule) => [rule.id, rule]));
  for (const { before, after } of changes) {
    if (
      (before && before.profile_id !== profile) ||
      (after && after.profile_id !== profile) ||
      (before && after && before.id !== after.id)
    )
      throw new RangeError("Inconsistent Series history");

    if (after?.deleted_at === null) {
      const { id, recurrence } = after;
      rules.set(id, { id, recurrence });
    } else {
      const id = (after ?? before)?.id;
      if (id !== undefined) rules.delete(id);
    }
  }
  return [...rules.values()];
}

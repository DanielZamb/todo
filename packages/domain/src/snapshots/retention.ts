import { Schema } from "effect";
import type { SnapshotManifest } from "./manifest.ts";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const day = 86_400_000;

/** The contents of an optional retention.json beside the manifests. */
export const SnapshotRetention = Schema.Struct({
  daily: Count,
  weekly: Count,
  pre_change_days: Count,
});
export type SnapshotRetention = typeof SnapshotRetention.Type;

export const defaultRetention: SnapshotRetention = {
  daily: 7,
  weekly: 4,
  pre_change_days: 30,
};

/** A Snapshot taken before a change keeps its own, longer retention. */
export const isPreChangeSnapshot = (reason: string) =>
  reason.startsWith("pre-") ||
  reason.startsWith("before Profile delete ") ||
  reason.startsWith("before import ");

export const newestFirst = (a: SnapshotManifest, b: SnapshotManifest) =>
  b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id);

/**
 * The Snapshots a prune removes, newest first. Walking from the newest, a
 * Snapshot stays when it is the newest of one of the latest `daily` UTC days
 * or `weekly` weeks, or when it was taken before a change and is younger than
 * `pre_change_days`. The newest Snapshot always stays.
 */
export function planPrune(
  manifests: readonly SnapshotManifest[],
  policy: SnapshotRetention,
  now: number,
): readonly SnapshotManifest[] {
  const values = [...manifests].sort(newestFirst);
  const days = new Set<string>();
  const weeks = new Set<number>();
  const keep = new Set<string | undefined>([values[0]?.id]);
  for (const value of values) {
    const calendarDay = value.created_at.slice(0, 10);
    const week = Math.floor(Date.parse(value.created_at) / (7 * day));
    if (
      (!days.has(calendarDay) && days.size < policy.daily) ||
      (!weeks.has(week) && weeks.size < policy.weekly) ||
      (isPreChangeSnapshot(value.reason) &&
        now - Date.parse(value.created_at) < policy.pre_change_days * day)
    )
      keep.add(value.id);
    days.add(calendarDay);
    weeks.add(week);
  }
  return values.filter((value) => !keep.has(value.id));
}

import { Schema } from "effect";
import { ProfileId, SeriesId, Version } from "./ids.ts";
import { type Task, TaskDetails } from "./task.ts";
import { Instant, TaskTime } from "./time.ts";

const Recurrence = Schema.Struct({
  dtstart: TaskTime,
  rrule: Schema.NonEmptyString,
  exdate: Schema.Array(TaskTime),
});
export const Series = Schema.Struct({
  id: SeriesId,
  profile_id: ProfileId,
  entity_version: Schema.Literal(1),
  row_version: Version,
  recurrence: Recurrence,
  task: TaskDetails,
  created_at: Instant,
  updated_at: Instant,
  deleted_at: Schema.NullOr(Instant),
});
export type Series = typeof Series.Type;

export { Recurrence };
export type Recurrence = typeof Recurrence.Type;

export const legacySeriesPrefix = "legacy-series:";

const decodeSeriesId = Schema.decodeUnknownSync(SeriesId);

export function seriesIdForTask(
  task: Pick<Task, "id" | "occurrence" | "legacy_series_detached">,
): SeriesId | null {
  return (
    task.occurrence?.series_id ??
    (task.legacy_series_detached
      ? null
      : decodeSeriesId(legacySeriesPrefix + task.id))
  );
}

import { CalendarDate, Instant, Task, TaskId, TimeZoneId } from "@todo/domain";
import { Schema } from "effect";
import { OperationPosition } from "../history/position.ts";

export const Cursor = Schema.NonEmptyString.pipe(Schema.brand("Cursor"));
export type Cursor = typeof Cursor.Type;

export const NonnegativeInteger = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
);

export const Through = Schema.Struct({
  generation: OperationPosition.fields.generation,
  seq: NonnegativeInteger,
}).annotate({
  description:
    "Committed position reflected by the view. Compare with a known write's operation_position only in the same Generation. Resume with the Cursor.",
});
export type Through = typeof Through.Type;

export const ViewClock = Schema.Struct({
  now: Instant,
  day: CalendarDate,
  time_zone: TimeZoneId,
});
export type ViewClock = typeof ViewClock.Type;

export const VisibleTask = Task.check(
  Schema.makeFilter((task) => task.deleted_at === null, {
    message: "The synced view excludes deleted Tasks",
  }),
);

export const GraphRow = Schema.Struct({
  task_id: TaskId,
  ready: Schema.Boolean,
  blocked: Schema.Boolean,
  open_blocker_count: NonnegativeInteger,
  remaining_energy: Schema.Struct({
    energy: NonnegativeInteger,
    unweighted: NonnegativeInteger,
  }),
});
export type GraphRow = typeof GraphRow.Type;

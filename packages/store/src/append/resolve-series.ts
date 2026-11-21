import {
  type Instant,
  inputLimits,
  nextOccurrenceTime,
  type Occurrence,
  OccurrenceId,
  occurrenceCursor,
  occurrenceFields,
  type Recurrence,
  rebaseTaskDetails,
  type Series,
  SeriesId,
  type Task,
  TaskDetails,
  TaskId,
  type TaskTime,
  Version,
} from "@todo/domain";
import { Schema } from "effect";
import { legacySeriesOrigin, seriesOccurrences } from "../projection/series.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

const version = Schema.decodeUnknownSync(Version);
const firstVersion = version(1);
const taskId = Schema.decodeUnknownSync(TaskId);
const seriesId = Schema.decodeUnknownSync(SeriesId);
const occurrenceId = Schema.decodeUnknownSync(OccurrenceId);
const details = Schema.decodeUnknownSync(TaskDetails);

export function startSeries(task: Task, recurrence: Recurrence) {
  try {
    const first = nextOccurrenceTime(recurrence);
    if (!first) return null;
    const series: Series = {
      id: seriesId(crypto.randomUUID()),
      profile_id: task.profile_id,
      entity_version: 1,
      row_version: firstVersion,
      recurrence,
      task: details(task),
      created_at: task.created_at,
      updated_at: task.updated_at,
      deleted_at: null,
    };
    return {
      task: {
        ...task,
        ...occurrenceFields({
          series,
          time: first,
          id: occurrenceId(crypto.randomUUID()),
        }),
      },
      series,
    };
  } catch {
    return null;
  }
}

export function firstSeriesTime(recurrence: Recurrence) {
  try {
    return nextOccurrenceTime(recurrence);
  } catch {
    return null;
  }
}

export function canChangeSeriesKind(
  reader: ReadLease,
  task: Task,
  series: Series,
  recurrence: Recurrence,
) {
  const oldKind = series.recurrence.dtstart.kind;
  const newKind = recurrence.dtstart.kind;
  return (
    !seriesOccurrences(reader, series).some(
      (other) =>
        other.id !== task.id &&
        (other.occurrence?.time?.kind ?? oldKind) !== newKind,
    ) &&
    (oldKind === newKind ||
      (legacySeriesOrigin(reader, series)?.id ?? task.id) === task.id)
  );
}

export function changeSeries(
  task: Task,
  previous: Series,
  recurrence: Recurrence,
) {
  if (
    recurrence.exdate.length >
      Math.max(inputLimits.exdates, previous.recurrence.exdate.length) ||
    task.tags.length >
      Math.max(inputLimits.tagsPerTask, previous.task.tags.length)
  )
    return null;

  try {
    const oldStart = previous.recurrence.dtstart;
    const origin =
      task.occurrence ??
      occurrenceFields({
        series: previous,
        time: oldStart,
        id: occurrenceId(crypto.randomUUID()),
      }).occurrence;
    const { time: previousTime, ...dateOrigin } = origin;
    const cursor =
      previousTime?.kind === recurrence.dtstart.kind
        ? previousTime
        : occurrenceCursor(recurrence.dtstart, dateOrigin);
    const series: Series = {
      ...previous,
      row_version: version(previous.row_version + 1),
      recurrence,
      task: rebaseTaskDetails(details(task), cursor, recurrence.dtstart),
      updated_at: task.updated_at,
    };
    const fields = occurrenceFields({ series, time: cursor, id: origin.id });
    return {
      task: {
        ...task,
        occurrence: fields.occurrence,
        scheduled_at: task.scheduled_at ?? fields.scheduled_at,
      },
      series,
    };
  } catch {
    return null;
  }
}

function sameTime(left: TaskTime, right: TaskTime): boolean {
  if (left.kind === "date")
    return right.kind === "date" && left.date === right.date;
  return (
    right.kind === "instant" &&
    left.utc === right.utc &&
    left.time_zone === right.time_zone
  );
}

export function seriesSuccessor(
  reader: ReadLease,
  before: Task,
  series: Series,
  occurredAt: Instant,
) {
  const siblings = seriesOccurrences(reader, series);
  const start = series.recurrence.dtstart;
  try {
    const cursor =
      before.occurrence === null
        ? start
        : occurrenceCursor(start, before.occurrence);
    const time = nextOccurrenceTime(series.recurrence, cursor);
    if (
      time === null ||
      siblings.some(
        ({ occurrence }) =>
          occurrence !== null &&
          sameTime(occurrenceCursor(start, occurrence), time),
      )
    )
      return { kind: "accepted", tasks: [] } as const;

    const task: Occurrence = {
      ...series.task,
      ...occurrenceFields({
        series,
        time,
        id: occurrenceId(crypto.randomUUID()),
      }),
      id: taskId(crypto.randomUUID()),
      profile_id: series.profile_id,
      version: firstVersion,
      status: "open",
      created_at: occurredAt,
      updated_at: occurredAt,
      deleted_at: null,
      completed_at: null,
    };
    return { kind: "accepted", tasks: [task] } as const;
  } catch {
    return { kind: "refused", reason: "validation" } as const;
  }
}

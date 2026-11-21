import { Schema } from "effect";
import { RRuleTemporal } from "rrule-temporal";
import { Temporal } from "temporal-polyfill";
import type { OccurrenceId } from "../entities/ids.ts";
import type { Recurrence, Series } from "../entities/series.ts";
import type { OccurrenceOrigin, TaskDetails } from "../entities/task.ts";
import { CalendarDate, TaskTime } from "../entities/time.ts";

const maxIterations = 100_000;
const maxCandidateEvaluations = 1_000_000;

const decodeTime = Schema.decodeUnknownSync(TaskTime);
const decodeDate = Schema.decodeUnknownSync(CalendarDate);

const zoned = (value: TaskTime) =>
  value.kind === "date"
    ? Temporal.PlainDate.from(value.date).toZonedDateTime("UTC")
    : Temporal.Instant.from(value.utc).toZonedDateTimeISO(value.time_zone);

const compact = (value: string) => value.replace(/[-:]/g, "");

function property(name: "DTSTART" | "EXDATE", value: TaskTime) {
  if (value.kind === "date") return `${name};VALUE=DATE:${compact(value.date)}`;
  const time = zoned(value);
  const local = time.toPlainDateTime();
  if (local.millisecond || local.microsecond || local.nanosecond)
    throw new Error("RFC 5545 recurrence times require whole seconds");
  if (name === "EXDATE")
    return `${name}:${compact(time.toInstant().toString())}`;
  if (
    local.toZonedDateTime(value.time_zone).epochNanoseconds !==
    time.epochNanoseconds
  )
    throw new Error(
      "DTSTART must use the first instant of an ambiguous local time",
    );
  return `${name};TZID=${value.time_zone}:${compact(local.toString({ smallestUnit: "second" }))}`;
}

function rule({ dtstart, rrule, exdate }: Recurrence) {
  const body = rrule.replace(/^RRULE:/i, "").toUpperCase();
  const names = new Set<string>();
  for (const part of body.split(";")) {
    if (!/^[A-Z]+=[A-Z0-9,+-]+$/.test(part))
      throw new Error("Expected one RFC 5545 RRULE");
    const name = part.slice(0, part.indexOf("="));
    if (names.has(name)) throw new Error(`Repeated RRULE part: ${name}`);
    names.add(name);
  }
  if (!names.has("FREQ")) throw new Error("RRULE requires FREQ");
  if (
    dtstart.kind === "date" &&
    /(?:^|;)(?:FREQ=(?:HOURLY|MINUTELY|SECONDLY)|BYHOUR=|BYMINUTE=|BYSECOND=)/.test(
      body,
    )
  )
    throw new Error("Date recurrence cannot select times");
  for (const excluded of exdate)
    if (excluded.kind !== dtstart.kind)
      throw new Error("EXDATE must have the DTSTART value kind");
  return new RRuleTemporal({
    temporal: Temporal,
    rruleString: [
      property("DTSTART", dtstart),
      `RRULE:${body}`,
      ...exdate.map((date) => property("EXDATE", date)),
    ].join("\n"),
    strict: true,
    maxIterations,
    maxCandidateEvaluations,
  });
}

export function nextOccurrenceTime(
  recurrence: Recurrence,
  after: TaskTime | null = null,
): TaskTime | null {
  const { dtstart } = recurrence;
  if (after !== null && after.kind !== dtstart.kind)
    throw new Error("Recurrence cursor must have the DTSTART value kind");
  const next = rule(recurrence).next(zoned(after ?? dtstart), after === null);
  if (next === null) return null;
  return decodeTime(
    dtstart.kind === "date"
      ? { kind: "date", date: next.toPlainDate().toString() }
      : {
          kind: "instant",
          utc: next.toInstant().toString(),
          time_zone: dtstart.time_zone,
        },
  );
}

export function occurrenceCursor(
  start: TaskTime,
  { date, time }: OccurrenceOrigin,
): TaskTime {
  if (time !== undefined) return time;
  return decodeTime(
    start.kind === "date"
      ? { kind: "date", date }
      : {
          kind: "instant",
          utc: Temporal.PlainDate.from(date)
            .toPlainDateTime(zoned(start).toPlainTime())
            .toZonedDateTime(start.time_zone)
            .toInstant()
            .toString(),
          time_zone: start.time_zone,
        },
  );
}

function shift(
  value: TaskTime | null,
  from: TaskTime,
  to: TaskTime,
): TaskTime | null {
  if (value === null) return null;
  const before = zoned(from).toPlainDateTime();
  const after = zoned(to).toPlainDateTime();
  return decodeTime(
    value.kind === "date"
      ? {
          kind: "date",
          date: Temporal.PlainDate.from(value.date)
            .add({ days: before.toPlainDate().until(after.toPlainDate()).days })
            .toString(),
        }
      : {
          kind: "instant",
          utc: zoned(value)
            .toPlainDateTime()
            .add(before.until(after, { largestUnit: "day" }))
            .toZonedDateTime(value.time_zone)
            .toInstant()
            .toString(),
          time_zone: value.time_zone,
        },
  );
}

export function rebaseTaskDetails(
  task: TaskDetails,
  from: TaskTime,
  to: TaskTime,
): TaskDetails {
  return {
    ...task,
    scheduled_at: shift(task.scheduled_at, from, to),
    due_at: shift(task.due_at, from, to),
  };
}

export function occurrenceFields({
  series,
  time,
  id,
}: {
  readonly series: Series;
  readonly time: TaskTime;
  readonly id: OccurrenceId;
}) {
  const start = series.recurrence.dtstart;
  return {
    occurrence: {
      id,
      series_id: series.id,
      date: decodeDate(zoned(time).toPlainDate().toString()),
      time,
    },
    scheduled_at:
      series.task.scheduled_at === null && series.task.due_at === null
        ? time
        : shift(series.task.scheduled_at, start, time),
    due_at: shift(series.task.due_at, start, time),
  };
}

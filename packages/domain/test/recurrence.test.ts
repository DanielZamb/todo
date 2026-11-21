import { expect, it } from "@effect/vitest";
import {
  nextOccurrenceTime,
  OccurrenceOrigin,
  occurrenceCursor,
  Recurrence,
  TaskTime,
} from "@todo/domain";
import { Schema } from "effect";

const rule = Schema.decodeUnknownSync(Recurrence);
const decodeTime = Schema.decodeUnknownSync(TaskTime);
const date = (date: string) => ({ kind: "date", date });
const instant = (utc: string) => ({
  kind: "instant",
  utc,
  time_zone: "America/New_York",
});

it("skips the excluded first date and exhausts COUNT", () => {
  const recurrence = rule({
    dtstart: date("2026-03-06"),
    rrule: "FREQ=DAILY;COUNT=2",
    exdate: [date("2026-03-06")],
  });
  expect(nextOccurrenceTime(recurrence)).toEqual(date("2026-03-07"));
  expect(
    nextOccurrenceTime(recurrence, decodeTime(date("2026-03-07"))),
  ).toBeNull();
});

it("keeps the local clock through DST and skips nonexistent local times", () => {
  const recurrence = rule({
    dtstart: instant("2026-03-07T07:30:00Z"),
    rrule: "FREQ=DAILY;COUNT=2",
    exdate: [],
  });
  expect(nextOccurrenceTime(recurrence, recurrence.dtstart)).toEqual(
    instant("2026-03-09T06:30:00Z"),
  );
});

it.each([
  ["FREQ=DAILY;FREQ=WEEKLY", "Repeated RRULE part: FREQ"],
  ["FREQ=HOURLY", "Date recurrence cannot select times"],
])("refuses date rules with invalid parts %s", (rrule, reason) => {
  const recurrence = rule({ dtstart: date("2026-03-06"), rrule, exdate: [] });
  expect(() => nextOccurrenceTime(recurrence)).toThrow(reason);
});

it("requires EXDATE to have the DTSTART value kind", () => {
  const recurrence = rule({
    dtstart: date("2026-03-06"),
    rrule: "FREQ=DAILY",
    exdate: [instant("2026-03-07T07:30:00Z")],
  });
  expect(() => nextOccurrenceTime(recurrence)).toThrow(
    "EXDATE must have the DTSTART value kind",
  );
});

it("refuses the second instant of a repeated wall-clock DTSTART", () => {
  const recurrence = rule({
    dtstart: instant("2026-11-01T06:30:00Z"),
    rrule: "FREQ=DAILY;COUNT=2",
    exdate: [],
  });
  expect(() => nextOccurrenceTime(recurrence)).toThrow(
    "DTSTART must use the first instant of an ambiguous local time",
  );
});

it("reconstructs a date-only legacy origin on the Series local clock", () => {
  const start = decodeTime(instant("2026-03-07T14:00:00Z"));
  const origin = Schema.decodeUnknownSync(OccurrenceOrigin)({
    id: "legacy",
    series_id: "legacy-series:task",
    date: "2026-03-08",
  });
  const actual = occurrenceCursor(start, origin);
  expect(actual).toEqual(instant("2026-03-08T13:00:00Z"));
});

it("stops an empty search after 100,000 recurrence iterations", () => {
  const recurrence = rule({
    dtstart: date("2000-01-01"),
    rrule: "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30;COUNT=1",
    exdate: [],
  });
  expect(() => nextOccurrenceTime(recurrence)).toThrow(
    "Maximum iterations (100000) exceeded in all()",
  );
});

it("stops a dense rule after 1,000,000 candidate evaluations", () => {
  const slots = (count: number) =>
    Array.from({ length: count }, (_, index) => index).join(",");
  const recurrence = rule({
    dtstart: instant("2026-01-01T05:00:00Z"),
    rrule: [
      "FREQ=YEARLY",
      "COUNT=2000000",
      "BYWEEKNO=1,2,3,4",
      "BYDAY=MO,TU,WE,TH,FR",
      `BYHOUR=${slots(24)}`,
      `BYMINUTE=${slots(60)}`,
      `BYSECOND=${slots(60)}`,
    ].join(";"),
    exdate: [],
  });
  const after = decodeTime(instant("2026-01-25T05:00:00Z"));
  expect(() => nextOccurrenceTime(recurrence, after)).toThrow(
    "Maximum candidate evaluations (1000000) exceeded in all()",
  );
}, 10_000);

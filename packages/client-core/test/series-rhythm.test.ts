import { expect, it } from "@effect/vitest";
import { Recurrence } from "@todo/domain";
import { Schema } from "effect";
import {
  calendarDateOf,
  defaultRuleDraft,
  glyphSlots,
  type Rhythm,
  type RuleDraft,
  rhythmOf,
  ruleDraft,
  ruleText,
  startOnDate,
  upcomingDates,
} from "../src/index.ts";

// The five approved Series originals start on Wed Nov 18, 2026 at 10:00 AM.
const start = {
  kind: "instant",
  utc: "2026-11-18T15:00:00Z",
  time_zone: "America/Bogota",
} as const;
const recurrence = (rrule: string, exdate: readonly unknown[] = []) =>
  Schema.decodeUnknownSync(Recurrence)({ dtstart: start, rrule, exdate });
const draftOf = (rrule: string) => ruleDraft(rrule);
const rhythm = (rrule: string, draft: RuleDraft = draftOf(rrule)) =>
  rhythmOf(recurrence(rrule), draft, "2026-11-22");
const weeks = (value: Rhythm) => {
  if (value.kind !== "weeks")
    throw new Error(`Expected weeks, got ${value.kind}`);
  return value;
};
const monthly = (value: Rhythm) => {
  if (value.kind !== "months")
    throw new Error(`Expected months, got ${value.kind}`);
  return value;
};
const next = (value: Rhythm) =>
  value.kind === "empty"
    ? []
    : value.next.map(({ label, gap }) => (gap ? `${label} ${gap}` : label));

it("reads each preset back from its rule and writes the same rule", () => {
  const rules = [
    ["FREQ=DAILY", "daily"],
    ["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "weekdays"],
    ["FREQ=WEEKLY;BYDAY=MO,WE,FR", "weekly"],
    ["FREQ=WEEKLY;BYDAY=SU", "weekly"],
    ["FREQ=MONTHLY;BYMONTHDAY=31", "monthly-date"],
    ["FREQ=MONTHLY;BYMONTHDAY=1", "monthly-date"],
    ["FREQ=MONTHLY;BYDAY=-1FR", "monthly-position"],
    ["FREQ=MONTHLY;BYDAY=2TU", "monthly-position"],
  ] as const;
  for (const [rule, preset] of rules) {
    expect(ruleDraft(rule).preset).toBe(preset);
    expect(ruleText(ruleDraft(rule))).toBe(rule);
  }
  expect(ruleDraft("FREQ=WEEKLY;BYDAY=MO,WE,FR").days).toEqual([
    "MO",
    "WE",
    "FR",
  ]);
  expect(ruleDraft("FREQ=MONTHLY;BYMONTHDAY=31").day).toBe(31);
  expect(ruleDraft("FREQ=MONTHLY;BYDAY=-1FR")).toMatchObject({
    position: -1,
    weekday: "FR",
  });
});

it("keeps every rule the presets do not write as a custom rule", () => {
  for (const rule of [
    "FREQ=DAILY;COUNT=3",
    "FREQ=DAILY;UNTIL=20260420",
    "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO",
    "FREQ=YEARLY",
    "FREQ=MONTHLY;BYDAY=5MO",
    "FREQ=MONTHLY;BYMONTHDAY=32",
    "FREQ=WEEKLY;BYDAY=MO,XX",
  ])
    expect(ruleDraft(rule).preset).toBe("custom");
});

it("lights a card's glyph where its rule falls", () => {
  const slots = (preset: RuleDraft["preset"], rule: string) =>
    glyphSlots(preset, draftOf(rule))
      .map((on) => (on ? 1 : 0))
      .join("");
  expect(slots("daily", "FREQ=DAILY")).toBe("1111111");
  expect(slots("weekdays", "FREQ=DAILY")).toBe("1111100");
  expect(slots("weekly", "FREQ=WEEKLY;BYDAY=MO,WE,FR")).toBe("1010100");
  expect(slots("weekly", "FREQ=DAILY")).toBe("1000000");
  expect(slots("monthly-date", "FREQ=MONTHLY;BYMONTHDAY=31")).toBe(
    "0000000000000000000000000001",
  );
  expect(slots("monthly-date", "FREQ=MONTHLY;BYMONTHDAY=1")).toBe(
    "1000000000000000000000000000",
  );
  expect(slots("monthly-position", "FREQ=MONTHLY;BYDAY=-1FR")).toBe(
    "0000000000000000000000000100",
  );
  expect(slots("monthly-position", "FREQ=MONTHLY;BYDAY=2TU")).toBe(
    "0000000010000000000000000000",
  );
  expect(slots("custom", "FREQ=DAILY;COUNT=3")).toBe("1001001");
});

it("draws the original's weekly rhythm: 3 days a week, 4 free, 35 in 12 weeks", () => {
  const value = weeks(rhythm("FREQ=WEEKLY;BYDAY=MO,WE,FR"));
  expect(value.meaning).toBe("3 days a week, 4 free.");
  expect([value.totalLabel, value.total]).toEqual(["In 12 weeks", 35]);
  expect([value.secondaryLabel, value.secondary, value.warn]).toEqual([
    "A week",
    "3",
    false,
  ]);
  expect(next(value)).toEqual([
    "Wed, Nov 18",
    "Fri, Nov 20 +2d",
    "Mon, Nov 23 +3d",
    "Wed, Nov 25 +2d",
    "Fri, Nov 27 +2d",
  ]);
  expect(value.columns).toHaveLength(12);
  expect(value.columns.map(({ month }) => month)).toEqual([
    "Nov",
    "",
    "",
    "Dec",
    "",
    "",
    "",
    "Jan",
    "",
    "",
    "",
    "Feb",
  ]);
  const first = value.columns[0]?.days ?? [];
  expect(first.map(({ date }) => date)).toEqual([
    "2026-11-16",
    "2026-11-17",
    "2026-11-18",
    "2026-11-19",
    "2026-11-20",
    "2026-11-21",
    "2026-11-22",
  ]);
  expect(first.map(({ hit }) => hit)).toEqual([
    false,
    false,
    true,
    false,
    true,
    false,
    false,
  ]);
  expect(first.map(({ before }) => before)).toEqual([
    true,
    true,
    false,
    false,
    false,
    false,
    false,
  ]);
  expect(first.map(({ start }) => start)).toEqual([
    false,
    false,
    true,
    false,
    false,
    false,
    false,
  ]);
  expect(first.map(({ today }) => today)).toEqual([
    false,
    false,
    false,
    false,
    false,
    false,
    true,
  ]);
  expect(
    value.columns.flatMap(({ days }) => days).filter(({ hit }) => hit),
  ).toHaveLength(35);
});

it("draws the original's weekdays rhythm: Monday to Friday, 58 in 12 weeks, 5 a week", () => {
  const value = weeks(rhythm("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"));
  expect(value.meaning).toBe("Monday to Friday. Weekends stay free.");
  expect([value.total, value.secondary]).toEqual([58, "5"]);
  expect(next(value)).toEqual([
    "Wed, Nov 18",
    "Thu, Nov 19 next day",
    "Fri, Nov 20 next day",
    "Mon, Nov 23 +3d",
    "Tue, Nov 24 next day",
  ]);
});

it("draws the original's daily rhythm: 82 in 12 weeks, 7 a week", () => {
  const value = weeks(rhythm("FREQ=DAILY"));
  expect(value.meaning).toBe("Every day, weekends included.");
  expect([value.total, value.secondary]).toEqual([82, "7"]);
  expect(next(value)).toEqual([
    "Wed, Nov 18",
    "Thu, Nov 19 next day",
    "Fri, Nov 20 next day",
    "Sat, Nov 21 next day",
    "Sun, Nov 22 next day",
  ]);
});

it("draws the original's last-Friday rhythm: 12 in 12 months, none skipped", () => {
  const value = monthly(rhythm("FREQ=MONTHLY;BYDAY=-1FR"));
  expect(value.meaning).toBe("The last Fri of each month. The date moves.");
  expect([value.totalLabel, value.total]).toEqual(["In 12 months", 12]);
  expect([value.secondaryLabel, value.secondary, value.warn]).toEqual([
    "Months skipped",
    "0",
    false,
  ]);
  expect(value.ribbons.map(({ month, label }) => `${month} ${label}`)).toEqual([
    "Nov 27",
    "Dec 25",
    "Jan 29",
    "Feb 26",
    "Mar 26",
    "Apr 30",
    "May 28",
    "Jun 25",
    "Jul 30",
    "Aug 27",
    "Sep 24",
    "Oct 29",
  ]);
  expect(next(value)).toEqual([
    "Fri, Nov 27",
    "Fri, Dec 25 +28d",
    "Fri, Jan 29 +35d",
    "Fri, Feb 26 +28d",
    "Fri, Mar 26 +28d",
  ]);
});

it("draws the original's 31st rhythm: 7 in 12 months, 5 skipped, in warning", () => {
  const value = monthly(rhythm("FREQ=MONTHLY;BYMONTHDAY=31"));
  expect(value.meaning).toBe("The 31st of each month, when the month has one.");
  expect([value.total, value.secondary, value.warn]).toEqual([7, "5", true]);
  expect(value.ribbons.map(({ month, label }) => `${month} ${label}`)).toEqual([
    "Nov skips",
    "Dec 31",
    "Jan 31",
    "Feb skips",
    "Mar 31",
    "Apr skips",
    "May 31",
    "Jun skips",
    "Jul 31",
    "Aug 31",
    "Sep skips",
    "Oct 31",
  ]);
  expect(value.ribbons.map(({ skipped }) => skipped)).toEqual([
    true,
    false,
    false,
    true,
    false,
    true,
    false,
    true,
    false,
    false,
    true,
    false,
  ]);
  expect(next(value)).toEqual([
    "Thu, Dec 31",
    "Sun, Jan 31 +31d",
    "Wed, Mar 31 +59d",
    "Mon, May 31 +61d",
    "Sat, Jul 31 +61d",
  ]);
});

it("marks each ribbon's own days: missing past the month's end, weekend, and before the start", () => {
  const value = monthly(rhythm("FREQ=MONTHLY;BYMONTHDAY=31"));
  const november = value.ribbons[0]?.cells ?? [];
  expect(november).toHaveLength(31);
  expect(
    november.filter(({ missing }) => missing).map(({ day }) => day),
  ).toEqual([31]);
  expect(november.filter(({ before }) => before)).toHaveLength(17);
  expect(
    november.filter(({ weekend }) => weekend).map(({ day }) => day),
  ).toEqual([1, 7, 8, 14, 15, 21, 22, 28, 29]);
  const february = value.ribbons[3]?.cells ?? [];
  expect(
    february.filter(({ missing }) => missing).map(({ day }) => day),
  ).toEqual([29, 30, 31]);
});

it("says how a plain day reads when a rule's day is not past the 28th", () => {
  expect(rhythm("FREQ=MONTHLY;BYMONTHDAY=1").meaning).toBe(
    "The 1st of each month.",
  );
  expect(rhythm("FREQ=MONTHLY;BYMONTHDAY=22").meaning).toBe(
    "The 22nd of each month.",
  );
  expect(rhythm("FREQ=MONTHLY;BYMONTHDAY=23").meaning).toBe(
    "The 23rd of each month.",
  );
  expect(rhythm("FREQ=MONTHLY;BYMONTHDAY=11").meaning).toBe(
    "The 11th of each month.",
  );
  expect(rhythm("FREQ=MONTHLY;BYDAY=2TU").meaning).toBe(
    "The second Tue of each month. The date moves.",
  );
});

it("states a custom rule as it falls and a single weekday as one day a week", () => {
  const custom = weeks(rhythm("FREQ=DAILY;COUNT=3"));
  expect(custom.meaning).toBe("A custom rule, shown as it falls.");
  // All three Occurrences fall in the first, partial week, which the per-week
  // average leaves out (candidate 16 starts counting at the first full week).
  expect([custom.total, custom.secondary]).toEqual([3, "0"]);
  expect(weeks(rhythm("FREQ=WEEKLY;BYDAY=SU")).meaning).toBe(
    "1 day a week, 6 free.",
  );
});

it("asks for a day or a start while the draft is not a rule", () => {
  expect(
    rhythmOf(
      null,
      { ...defaultRuleDraft, preset: "weekly", days: [] },
      "2026-11-22",
    ),
  ).toEqual({
    kind: "empty",
    meaning: "Pick at least one day to see the rhythm.",
  });
  expect(rhythmOf(null, defaultRuleDraft, "2026-11-22")).toEqual({
    kind: "empty",
    meaning: "Choose a start date to see the rhythm.",
  });
});

it("reads the start date in the rule's own time zone", () => {
  const lateEvening = Schema.decodeUnknownSync(Recurrence)({
    dtstart: {
      kind: "instant",
      utc: "2026-11-19T03:00:00Z",
      time_zone: "America/Bogota",
    },
    rrule: "FREQ=DAILY",
    exdate: [],
  });
  expect(
    upcomingDates(lateEvening, Date.parse("2026-11-20T00:00:00Z")),
  ).toEqual(["2026-11-18", "2026-11-19", "2026-11-20"]);
  const dateOnly = Schema.decodeUnknownSync(Recurrence)({
    dtstart: { kind: "date", date: "2026-11-18" },
    rrule: "FREQ=WEEKLY;BYDAY=MO,WE,FR",
    exdate: [],
  });
  expect(
    next(rhythmOf(dateOnly, ruleDraft(dateOnly.rrule), "2026-11-22"))[0],
  ).toBe("Wed, Nov 18");
});

it("leaves an excluded Occurrence out of the rhythm", () => {
  const excluded = recurrence("FREQ=WEEKLY;BYDAY=MO,WE,FR", [
    {
      kind: "instant",
      utc: "2026-11-20T15:00:00Z",
      time_zone: "America/Bogota",
    },
  ]);
  const value = weeks(
    rhythmOf(excluded, ruleDraft(excluded.rrule), "2026-11-22"),
  );
  expect(value.total).toBe(34);
  expect(next(value).slice(0, 3)).toEqual([
    "Wed, Nov 18",
    "Mon, Nov 23 +5d",
    "Wed, Nov 25 +2d",
  ]);
});

it("counts weeks of gap as weeks only below four weeks", () => {
  const spaced = recurrence("FREQ=WEEKLY;BYDAY=MO");
  const value = weeks(rhythmOf(spaced, ruleDraft(spaced.rrule), "2026-11-22"));
  expect(next(value).slice(0, 3)).toEqual([
    "Mon, Nov 23",
    "Mon, Nov 30 +1w",
    "Mon, Dec 7 +1w",
  ]);
});

it("moves a start to another date and keeps its time of day in its own zone", () => {
  expect(startOnDate(start as never, "2026-11-20")).toEqual({
    kind: "instant",
    utc: "2026-11-20T15:00:00Z",
    time_zone: "America/Bogota",
  });
  expect(
    startOnDate({ kind: "date", date: "2026-11-18" } as never, "2026-12-01"),
  ).toEqual({
    kind: "date",
    date: "2026-12-01",
  });
  expect(calendarDateOf(startOnDate(start as never, "2027-02-28"))).toBe(
    "2027-02-28",
  );
});

it("keeps the local time of a start across a daylight-saving change", () => {
  const newYork = {
    kind: "instant",
    utc: "2026-10-30T14:00:00Z",
    time_zone: "America/New_York",
  } as never;
  expect(startOnDate(newYork, "2026-10-31")).toEqual({
    kind: "instant",
    utc: "2026-10-31T14:00:00Z",
    time_zone: "America/New_York",
  });
  expect(startOnDate(newYork, "2026-11-02")).toEqual({
    kind: "instant",
    utc: "2026-11-02T15:00:00Z",
    time_zone: "America/New_York",
  });
  expect(calendarDateOf(newYork)).toBe("2026-10-30");
});

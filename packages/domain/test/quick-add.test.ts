import { expect, it } from "@effect/vitest";
import { parseQuickAdd, QuickAddInput } from "@todo/domain";
import { Option, Result, Schema } from "effect";

const input = Schema.decodeUnknownSync(QuickAddInput);
const clock = { now: "2026-10-27T02:00:00Z", time_zone: "America/Bogota" };
const parse = (text: string, time: Partial<typeof clock> = {}) =>
  parseQuickAdd(input({ text, ...clock, ...time }));
const defaultFields = {
  due_at: null,
  scheduled_at: null,
  priority: "P3",
  tags: [],
  project: null,
};

it("keeps plain words and unrecognized syntax in the title", () => {
  expect(parse("Pay rent")).toEqual(
    Result.succeed({ title: "Pay rent", ...defaultFields }),
  );
  expect(
    parse(
      'Words p5 due:soon scheduled never june # @ 09:00 "tomorrow" due: "fri" fridayish ſat',
    ),
  ).toEqual(
    Result.succeed({
      ...defaultFields,
      title:
        "Words p5 due:soon scheduled never june # @ 09:00 tomorrow due: fri fridayish ſat",
    }),
  );
});

it("keeps quoted title words and sorts and deduplicates lowercased Tag names", () => {
  expect(
    parse(
      `Prepare #"Deep Focus" @'Client Project' "#literal" 'P1' #Zulu #alpha #"deep FOCUS" #Alpha p4`,
    ),
  ).toEqual(
    Result.succeed({
      title: "Prepare #literal P1",
      due_at: null,
      scheduled_at: null,
      priority: "P4",
      tags: ["alpha", "deep focus", "zulu"],
      project: "Client Project",
    }),
  );
  expect(parse('Go #" Feat , Foo "')).toEqual(
    Result.succeed({ ...defaultFields, title: "Go", tags: [" feat , foo "] }),
  );
});

it("uses the supplied clock and zone to choose the Planning day", () => {
  expect(
    parse("Ship tomorrow scheduled:fri 10am p1 #Launch #launch @Client"),
  ).toEqual(
    Result.succeed({
      title: "Ship",
      due_at: { kind: "date", date: "2026-10-27" },
      scheduled_at: {
        kind: "instant",
        utc: "2026-10-30T15:00:00Z",
        time_zone: "America/Bogota",
      },
      priority: "P1",
      tags: ["launch"],
      project: "Client",
    }),
  );
  expect(parse("Read tomorrow", { time_zone: "Asia/Tokyo" })).toEqual(
    Result.succeed({
      ...defaultFields,
      title: "Read",
      due_at: { kind: "date", date: "2026-10-28" },
    }),
  );
  expect(parse("Meet Monday", { now: "2026-10-26T17:00:00Z" })).toEqual(
    Result.succeed({
      ...defaultFields,
      title: "Meet",
      due_at: { kind: "date", date: "2026-11-02" },
    }),
  );
});

it("resolves midnight and noon at the given date and preserves the zone spelling", () => {
  expect(parse("Meet due:2026-12-01 12am SCHEDULED tomorrow 12pm")).toEqual(
    Result.succeed({
      ...defaultFields,
      title: "Meet",
      due_at: {
        kind: "instant",
        utc: "2026-12-01T05:00:00Z",
        time_zone: "America/Bogota",
      },
      scheduled_at: {
        kind: "instant",
        utc: "2026-10-27T17:00:00Z",
        time_zone: "America/Bogota",
      },
    }),
  );
  expect(parse("Read today 10am", { time_zone: "america/new_york" })).toEqual(
    Result.succeed({
      ...defaultFields,
      title: "Read",
      due_at: {
        kind: "instant",
        utc: "2026-10-26T14:00:00Z",
        time_zone: "america/new_york",
      },
    }),
  );
});

it.each([
  ["Ship p3 P3", "Use one priority"],
  ["Ship @Client @Client", "Use one Project"],
  ["Ship tomorrow fri", "Use one due date"],
  ["Ship scheduled:today scheduled tomorrow", "Use one scheduled date"],
  ["Ship due:2026-02-30", "RangeError: invalid date string"],
  ["Meet tomorrow 0am", "Hour must be between 1 and 12"],
  ["Meet tomorrow 13am", "Hour must be between 1 and 12"],
  ["Meet scheduled:fri 10:60pm", "Minute must be between 0 and 59"],
  ["   ", "Add a title. Dates, p1-p4, #tags and @project are not part of it."],
  [
    "tomorrow p1 #tag @Client",
    "Add a title. Dates, p1-p4, #tags and @project are not part of it.",
  ],
])("refuses %j with the candidate message", (text, message) => {
  expect(parse(text)).toEqual(Result.fail(message));
});

it.each([
  [
    "Meet 2026-03-08 2:30am",
    "RangeError: nonexistent instant: local time does not exist in this time zone (DST gap)",
  ],
  [
    "Meet 2026-11-01 1:30am",
    "RangeError: ambiguous instant: use a 'disambiguation' option to resolve",
  ],
])("rejects the local civil clock in %j", (text, message) => {
  expect(parse(text, { time_zone: "America/New_York" })).toEqual(
    Result.fail(message),
  );
});

it("keeps the candidate's historical second offsets and earliest four-digit year", () => {
  expect(parse("Ship 1870-01-01 12am", { time_zone: "Europe/Paris" })).toEqual(
    Result.succeed({
      ...defaultFields,
      title: "Ship",
      due_at: {
        kind: "instant",
        utc: "1869-12-31T23:50:39Z",
        time_zone: "Europe/Paris",
      },
    }),
  );
  expect(parse("Ship 0000-01-01 12am")).toEqual(
    Result.succeed({
      ...defaultFields,
      title: "Ship",
      due_at: {
        kind: "instant",
        utc: "0000-01-01T04:56:16Z",
        time_zone: "America/Bogota",
      },
    }),
  );
  expect(parse("Ship tomorrow", { now: "0000-01-01T02:00:00Z" })).toEqual(
    Result.succeed({
      ...defaultFields,
      title: "Ship",
      due_at: { kind: "date", date: "0000-01-01" },
    }),
  );
});

it("checks the supplied instant's precision independently of its Schema limit", () => {
  expect(
    parse("Read today 12am", { now: "2026-10-27T02:00:00.123456789Z" }),
  ).toEqual(
    Result.succeed({
      ...defaultFields,
      title: "Read",
      due_at: {
        kind: "instant",
        utc: "2026-10-26T05:00:00Z",
        time_zone: "America/Bogota",
      },
    }),
  );
  expect(parse("Read", { now: "2026-10-27T02:00:00.1234567890Z" })).toEqual(
    Result.fail(
      "RangeError: '2026-10-27T02:00:00.1234567890Z' is not a valid Temporal.Instant string",
    ),
  );
});

it("admits 2,000 UTF-16 units and a 40-character now at the input boundary", () => {
  const decode = Schema.decodeUnknownOption(QuickAddInput);
  const text = "🌿".repeat(1000);
  const now = "2026-10-27T02:00:00.1234567890123456789Z";
  expect(
    Option.isSome(decode({ text, now, time_zone: "America/Bogota" })),
  ).toBe(true);
  for (const invalid of [
    { text: "" },
    { text: `${text}x` },
    { now: now.replace("Z", "0Z") },
  ])
    expect(
      decode({ text, now, time_zone: "America/Bogota", ...invalid }),
    ).toEqual(Option.none());
});

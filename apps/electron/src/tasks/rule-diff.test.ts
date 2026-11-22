import { expect, it } from "@effect/vitest";
import { ruleDiff, ruleSide } from "./rule-diff.ts";

const base = "FREQ=WEEKLY;BYDAY=MO,WE,FR,SU";
const mine = "FREQ=WEEKLY;BYDAY=MO,TU,WE,FR,SU";
const theirs = "FREQ=WEEKLY;BYDAY=MO,WE,SU";

it("marks, day by day, what a side has that the other lacks: yours marks Tue and Fri, theirs marks nothing", () => {
  const { mine: yours, latest } = ruleDiff(mine, theirs);
  // The seven-day glyph, Monday first.
  expect(yours.slots).toEqual([
    { on: true, marked: false },
    { on: true, marked: true },
    { on: true, marked: false },
    { on: false, marked: false },
    { on: true, marked: true },
    { on: false, marked: false },
    { on: true, marked: false },
  ]);
  expect(yours.days).toEqual([
    { name: "Mon", marked: false },
    { name: "Tue", marked: true },
    { name: "Wed", marked: false },
    { name: "Fri", marked: true },
    { name: "Sun", marked: false },
  ]);
  expect(latest.slots).toEqual([
    { on: true, marked: false },
    { on: false, marked: false },
    { on: true, marked: false },
    { on: false, marked: false },
    { on: false, marked: false },
    { on: false, marked: false },
    { on: true, marked: false },
  ]);
  expect(latest.days).toEqual([
    { name: "Mon", marked: false },
    { name: "Wed", marked: false },
    { name: "Sun", marked: false },
  ]);
});

it("marks the RRULE by BYDAY entry, never as one block", () => {
  const { mine: yours, latest } = ruleDiff(mine, theirs);
  expect(yours.tokens).toEqual([
    { text: "FREQ=WEEKLY;BYDAY=MO,", marked: false },
    { text: "TU", marked: true },
    { text: ",WE,", marked: false },
    { text: "FR", marked: true },
    { text: ",SU", marked: false },
  ]);
  expect(latest.tokens).toEqual([
    { text: "FREQ=WEEKLY;BYDAY=MO,WE,SU", marked: false },
  ]);
  // The text is put back as it was.
  expect(yours.tokens.map(({ text }) => text).join("")).toBe(mine);
});

it("marks nothing on a shared rule, and the preset only when the presets differ", () => {
  const same = ruleDiff(mine, mine);
  expect(same.mine.slots.every(({ marked }) => !marked)).toBe(true);
  expect(same.mine.tokens).toEqual([{ text: mine, marked: false }]);
  expect(same.mine.preset).toEqual({
    key: "weekly",
    name: "Weekly on chosen days",
    marked: false,
  });
  // Sat and Sun are where Daily has a day Weekdays lacks; FREQ differs as a whole part.
  const kinds = ruleDiff("FREQ=DAILY", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
  expect(kinds.mine.preset).toEqual({
    key: "daily",
    name: "Daily",
    marked: true,
  });
  expect(kinds.mine.slots.map(({ marked }) => marked)).toEqual([
    false,
    false,
    false,
    false,
    false,
    true,
    true,
  ]);
  expect(kinds.mine.days).toEqual([]);
  expect(kinds.mine.tokens).toEqual([
    { text: "FREQ=", marked: false },
    { text: "DAILY", marked: true },
  ]);
});

it("draws a monthly rule as the dialog's 28-day glyph with its own day marked", () => {
  const { mine: third, latest: seventh } = ruleDiff(
    "FREQ=MONTHLY;BYMONTHDAY=3",
    "FREQ=MONTHLY;BYMONTHDAY=7",
  );
  expect(third.slots).toHaveLength(28);
  expect(third.slots.flatMap(({ on }, slot) => (on ? [slot] : []))).toEqual([
    2,
  ]);
  expect(third.slots[2]).toEqual({ on: true, marked: true });
  expect(seventh.slots[6]).toEqual({ on: true, marked: true });
  expect(third.tokens).toEqual([
    { text: "FREQ=MONTHLY;BYMONTHDAY=", marked: false },
    { text: "3", marked: true },
  ]);
});

it("compares a side with the rule it started from the same way", () => {
  // The base Mon Wed Fri Sun against yours: only Tue is new.
  expect(ruleSide(mine, base).days.filter(({ marked }) => marked)).toEqual([
    { name: "Tue", marked: true },
  ]);
});

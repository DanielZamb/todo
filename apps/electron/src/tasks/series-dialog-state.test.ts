import { expect, it } from "@effect/vitest";
import type { SeriesRule } from "@todo/contract";
import {
  escapeGoesBack,
  initialSeriesDraft,
  isCustomRule,
  resolutionHold,
  ruleWords,
  type SeriesDraft,
  seriesAlert,
  seriesControls,
  seriesRecurrence,
  seriesReducer,
  seriesStartFor,
  seriesValid,
} from "./series-dialog-state.ts";
import type { WriteState } from "./task-write.ts";

const bogota = (utc: string) =>
  ({ kind: "instant", utc, time_zone: "America/Bogota" }) as const;
const stored = (rrule: string, exdate: readonly unknown[] = []) =>
  ({
    id: "series-1",
    recurrence: { dtstart: bogota("2026-11-18T15:00:00Z"), rrule, exdate },
  }) as unknown as SeriesRule;
const start = { kind: "date", date: "2026-11-22" } as never;
const weekly = stored("FREQ=WEEKLY;BYDAY=MO,WE,FR");

it("starts a new Series when the Task is scheduled, else when it is due, else today", () => {
  const scheduled = bogota("2026-11-18T15:00:00Z") as never;
  const due = { kind: "date", date: "2026-11-20" } as never;
  expect(
    seriesStartFor({ scheduled_at: scheduled, due_at: due }, "2026-11-22"),
  ).toBe(scheduled);
  expect(
    seriesStartFor({ scheduled_at: null, due_at: due }, "2026-11-22"),
  ).toBe(due);
  expect(
    seriesStartFor({ scheduled_at: null, due_at: null }, "2026-11-22"),
  ).toEqual({
    kind: "date",
    date: "2026-11-22",
  });
});

it("opens on the stored rule and its start, or on daily from the Task's start", () => {
  expect(initialSeriesDraft(weekly, start)).toEqual({
    rule: {
      preset: "weekly",
      days: ["MO", "WE", "FR"],
      day: 1,
      position: 1,
      weekday: "MO",
    },
    start: bogota("2026-11-18T15:00:00Z"),
  });
  expect(initialSeriesDraft(undefined, start)).toEqual({
    rule: { preset: "daily", days: ["MO"], day: 1, position: 1, weekday: "MO" },
    start,
  });
});

it("tells a custom rule from a preset", () => {
  expect(isCustomRule(stored("FREQ=DAILY;COUNT=3"))).toBe(true);
  expect(isCustomRule(stored("FREQ=DAILY;UNTIL=20260420"))).toBe(true);
  expect(isCustomRule(weekly)).toBe(false);
  expect(isCustomRule(undefined)).toBe(false);
});

it("changes one part of the draft at a time and keeps the rest", () => {
  const draft = initialSeriesDraft(weekly, start);
  expect(seriesReducer(draft, { type: "preset", preset: "weekdays" })).toEqual({
    ...draft,
    rule: { ...draft.rule, preset: "weekdays" },
  });
  expect(
    seriesReducer(draft, { type: "day", day: "TU", on: true }).rule.days,
  ).toEqual(["MO", "WE", "FR", "TU"]);
  expect(
    seriesReducer(draft, { type: "day", day: "WE", on: false }).rule.days,
  ).toEqual(["MO", "FR"]);
  expect(seriesReducer(draft, { type: "dayOfMonth", day: 31 }).rule.day).toBe(
    31,
  );
  expect(
    seriesReducer(draft, { type: "position", position: -1 }).rule.position,
  ).toBe(-1);
  expect(
    seriesReducer(draft, { type: "weekday", weekday: "FR" }).rule.weekday,
  ).toBe("FR");
  expect(seriesReducer(draft, { type: "start", start }).start).toBe(start);
  expect(seriesReducer(draft, { type: "start", start: null }).start).toBeNull();
});

it("is a rule only with a start, a day for a weekly pattern and a day of month from 1 to 31", () => {
  const draft = initialSeriesDraft(weekly, start);
  const valid = (patch: Partial<SeriesDraft["rule"]>, at = draft.start) =>
    seriesValid({ rule: { ...draft.rule, ...patch }, start: at });
  expect(valid({})).toBe(true);
  expect(valid({}, null)).toBe(false);
  expect(valid({ days: [] })).toBe(false);
  expect(valid({ preset: "daily", days: [] })).toBe(true);
  expect(valid({ day: 0 })).toBe(false);
  expect(valid({ day: 32 })).toBe(false);
  expect(valid({ day: 1.5 })).toBe(false);
  expect(valid({ day: 31 })).toBe(true);
  expect(valid({ day: 1 })).toBe(true);
});

it("writes the recurrence the draft means, in weekday order, keeping the exclusions", () => {
  const excluded = stored("FREQ=WEEKLY;BYDAY=MO,WE,FR", [
    bogota("2026-11-20T15:00:00Z"),
  ]);
  let draft = initialSeriesDraft(excluded, start);
  draft = seriesReducer(draft, { type: "day", day: "TU", on: true });
  expect(seriesRecurrence(draft, excluded)).toEqual({
    dtstart: bogota("2026-11-18T15:00:00Z"),
    rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,FR",
    exdate: [bogota("2026-11-20T15:00:00Z")],
  });
  expect(
    seriesRecurrence(initialSeriesDraft(undefined, start), undefined),
  ).toEqual({
    dtstart: start,
    rrule: "FREQ=DAILY",
    exdate: [],
  });
});

it("writes nothing while the draft is not a rule, and keeps a custom rule as it is", () => {
  const noDays = seriesReducer(
    { ...initialSeriesDraft(weekly, start) },
    { type: "preset", preset: "weekly" },
  );
  expect(
    seriesRecurrence({ ...noDays, rule: { ...noDays.rule, days: [] } }, weekly),
  ).toBeNull();
  const custom = stored("FREQ=DAILY;COUNT=3");
  expect(seriesRecurrence(initialSeriesDraft(custom, start), custom)).toEqual({
    dtstart: bogota("2026-11-18T15:00:00Z"),
    rrule: "FREQ=DAILY;COUNT=3",
    exdate: [],
  });
});

it("says what the dialog lets a person do", () => {
  const controls = (
    stored: boolean,
    custom: boolean,
    valid: boolean,
    locked: boolean,
  ) => seriesControls({ stored, custom, valid, locked });
  expect(controls(false, false, true, false)).toEqual({
    patterns: true,
    details: true,
    start: true,
    skip: "hidden",
    save: true,
    saveLabel: "Create Series",
    ruleLabel: "RFC 5545",
    note: null,
  });
  expect(controls(true, false, true, false)).toMatchObject({
    skip: "enabled",
    saveLabel: "Save Series",
    save: true,
  });
  expect(controls(true, false, false, false)).toMatchObject({
    save: false,
    skip: "enabled",
  });
  expect(controls(true, true, true, false)).toEqual({
    patterns: false,
    details: true,
    start: false,
    skip: "enabled",
    save: false,
    saveLabel: "Save Series",
    ruleLabel: "RFC 5545 · Read only",
    note: "This custom rule is preserved. Preset editing is unavailable.",
  });
  expect(controls(true, false, true, true)).toEqual({
    patterns: false,
    details: false,
    start: false,
    skip: "disabled",
    save: false,
    saveLabel: "Save Series",
    ruleLabel: "RFC 5545",
    note: null,
  });
  expect(controls(false, false, true, true).skip).toBe("hidden");
});

it("shows a refusal, a failure, an unknown outcome or a stale scope inline, and nothing otherwise", () => {
  const refused = {
    kind: "refused",
    reason:
      "This Task changed. Review the latest accepted Version before retrying.",
    current: null,
    refusal: {},
  } as unknown as WriteState;
  const failed = {
    kind: "failed",
    error: { message: "Could not reach the server." },
  } as unknown as WriteState;
  const unknown = {
    kind: "unknown",
    code: "write_outcome_unknown",
    reason: "The write may have been applied. Check History.",
    recovery: { kind: "history" },
  } as WriteState;
  expect(seriesAlert(refused)).toBe(
    "This Task changed. Review the latest accepted Version before retrying.",
  );
  expect(seriesAlert(failed)).toBe("Could not reach the server.");
  expect(seriesAlert(unknown)).toBe(
    "The write may have been applied. Check History.",
  );
  expect(seriesAlert({ kind: "stale_scope" })).toBe(
    "The authorized scope changed. Check History before trying again.",
  );
  for (const quiet of [
    { kind: "idle" },
    { kind: "pending" },
    { kind: "settled", operation_position: 1 },
  ] as unknown as WriteState[])
    expect(seriesAlert(quiet)).toBeUndefined();
});

it("keeps Save Series and Skip Occurrence on while the editor is not locked: a standing conflict turns a press into a review, which the dialog decides", () => {
  expect(
    seriesControls({ stored: true, custom: false, valid: true, locked: false }),
  ).toMatchObject({ skip: "enabled", save: true, saveLabel: "Save Series" });
  expect(
    seriesControls({ stored: true, custom: false, valid: true, locked: true }),
  ).toMatchObject({ skip: "disabled", save: false });
});

it("takes Escape as Back from the view inside the Series dialog, and closes the dialog otherwise", () => {
  expect(escapeGoesBack(true, "escape-key")).toBe(true);
  expect(escapeGoesBack(false, "escape-key")).toBe(false);
  // A press on Close or outside the dialog is not Back, view or not.
  expect(escapeGoesBack(true, "close-press")).toBe(false);
  expect(escapeGoesBack(true, "outside-press")).toBe(false);
});

it("holds Save resolution while the dialog's own rule is not valid, so the latest rule is never written in its place", () => {
  const rule = {
    dtstart: { kind: "date", date: "2026-11-18" },
    rrule: "FREQ=DAILY",
    exdate: [],
  } as never;
  expect(resolutionHold("save", null)).toBe("Fix the Series rule first");
  expect(resolutionHold("save", rule)).toBeUndefined();
  // A refused Skip carries no rule, so an invalid rule holds nothing.
  expect(resolutionHold("skip", null)).toBeUndefined();
  expect(resolutionHold("skip", rule)).toBeUndefined();
});

it("words a rule for a conflict card: the preset, a weekly rule's days one word each, then the RFC 5545 text", () => {
  expect(ruleWords("FREQ=WEEKLY;BYDAY=MO,WE,FR")).toBe(
    "Weekly on chosen days Mon Wed Fri (FREQ=WEEKLY;BYDAY=MO,WE,FR)",
  );
  expect(ruleWords("FREQ=WEEKLY;BYDAY=MO,TU,WE,FR")).toBe(
    "Weekly on chosen days Mon Tue Wed Fri (FREQ=WEEKLY;BYDAY=MO,TU,WE,FR)",
  );
  expect(ruleWords("FREQ=DAILY")).toBe("Daily (FREQ=DAILY)");
  expect(ruleWords("FREQ=MONTHLY;BYMONTHDAY=5")).toBe(
    "Monthly by date (FREQ=MONTHLY;BYMONTHDAY=5)",
  );
  // Two monthly dates read differently, so a card is never identical to its other side.
  expect(ruleWords("FREQ=MONTHLY;BYMONTHDAY=15")).not.toBe(
    ruleWords("FREQ=MONTHLY;BYMONTHDAY=5"),
  );
});

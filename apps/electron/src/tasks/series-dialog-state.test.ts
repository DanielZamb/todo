import { expect, it } from "@effect/vitest";
import { ruleDraft } from "@todo/client-core";
import type { SeriesRule } from "@todo/contract";
import {
  canSetTaskRecurrence,
  closeDecision,
  conflictBase,
  escapeGoesBack,
  initialSeriesDraft,
  isCustomRule,
  recurrenceControls,
  resolutionHold,
  ruleWords,
  type SeriesDraft,
  seriesAction,
  seriesAlert,
  seriesControls,
  seriesDraftDiffers,
  seriesRecurrence,
  seriesReducer,
  seriesSides,
  seriesStartFor,
  seriesValid,
} from "./series-dialog-state.ts";
import { draftValues } from "./task-editor-state.ts";
import { fixtureTask } from "./task-fixture.ts";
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
    held: false,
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
    held: false,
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
    held: false,
    saveLabel: "Save Series",
    ruleLabel: "RFC 5545",
    note: null,
  });
  expect(controls(false, false, true, true).skip).toBe("hidden");
});

it("holds Save Series and Skip Occurrence (dimmed) only while a conflict stands", () => {
  const held = (conflict: boolean) =>
    seriesControls({
      stored: true,
      custom: false,
      valid: true,
      locked: false,
      conflict,
    }).held;
  expect(held(true)).toBe(true);
  expect(held(false)).toBe(false);
  // Held is how it looks: the presses still work (a press opens the review).
  expect(
    seriesControls({
      stored: true,
      custom: false,
      valid: true,
      locked: false,
      conflict: true,
    }),
  ).toMatchObject({ save: true, skip: "enabled", held: true });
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
  // A refusal that names the latest accepted Task is the conflict, said by the note and the view: not an error line, and
  // never the red Version text in the view's footer.
  expect(
    seriesAlert({
      ...(refused as object),
      current: { id: "task-1" },
      reason:
        "The Task Version is stale. Review the current Task before making another edit.",
    } as unknown as WriteState),
  ).toBeUndefined();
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

const opened = {
  dtstart: bogota("2026-11-18T15:00:00Z"),
  rrule: "FREQ=WEEKLY;BYDAY=MO,WE,FR,SU",
  exdate: [],
} as never;
const startAt = bogota("2026-11-18T15:00:00Z") as never;
const tuesdayAdded: SeriesDraft = {
  rule: ruleDraft("FREQ=WEEKLY;BYDAY=MO,TU,WE,FR,SU"),
  start: startAt,
};
const unchanged: SeriesDraft = {
  rule: ruleDraft("FREQ=WEEKLY;BYDAY=MO,WE,FR,SU"),
  start: startAt,
};

it("tells a draft that is anything but the rule it opened on, whatever order the days were toggled in", () => {
  expect(seriesDraftDiffers(tuesdayAdded, opened, startAt)).toBe(true);
  expect(seriesDraftDiffers(unchanged, opened, startAt)).toBe(false);
  // The days are a set: the same days in another order are not a change.
  expect(
    seriesDraftDiffers(
      {
        ...unchanged,
        rule: { ...unchanged.rule, days: ["SU", "FR", "WE", "MO"] },
      },
      opened,
      startAt,
    ),
  ).toBe(false);
  // The start is part of the draft.
  expect(
    seriesDraftDiffers(
      { ...unchanged, start: bogota("2026-11-19T15:00:00Z") as never },
      opened,
      startAt,
    ),
  ).toBe(true);
  // A new Series opens on the daily default at its start.
  expect(
    seriesDraftDiffers(
      { rule: ruleDraft("FREQ=DAILY"), start: startAt },
      undefined,
      startAt,
    ),
  ).toBe(false);
  expect(seriesDraftDiffers(tuesdayAdded, undefined, startAt)).toBe(true);
});

it("parks the draft a conflict refused when the dialog closes, and drops one nothing refused", () => {
  const first = fixtureTask({ version: 1 as never });
  const input = {
    draft: tuesdayAdded,
    openedOn: opened,
    base: first,
    start: startAt,
  };
  // Escape, the X or an outside press with the conflict standing: parked with the rule it started from and the Task it
  // opened on.
  expect(
    closeDecision({ ...input, conflict: true, fromParked: false }),
  ).toEqual({
    kind: "park",
    rule: { draft: tuesdayAdded, openedOn: opened, base: first },
  });
  // No refusal: today's drop.
  expect(
    closeDecision({ ...input, conflict: false, fromParked: false }),
  ).toEqual({ kind: "drop" });
  // A conflict but nothing changed from the rule it opened on: nothing to keep.
  expect(
    closeDecision({
      draft: unchanged,
      openedOn: opened,
      base: first,
      start: startAt,
      conflict: true,
      fromParked: false,
    }),
  ).toEqual({ kind: "drop" });
  // No draft yet (the dialog never rendered one).
  expect(
    closeDecision({
      draft: undefined,
      openedOn: opened,
      base: first,
      start: startAt,
      conflict: true,
      fromParked: false,
    }),
  ).toEqual({ kind: "drop" });
});

it("never loses a draft the dialog was opened from: it is kept as changed, or taken away once it is back to the rule it started from", () => {
  const first = fixtureTask({ version: 1 as never });
  const input = {
    openedOn: opened,
    base: first,
    start: startAt,
    conflict: false,
    fromParked: true,
  };
  expect(closeDecision({ ...input, draft: tuesdayAdded })).toEqual({
    kind: "park",
    rule: { draft: tuesdayAdded, openedOn: opened, base: first },
  });
  expect(closeDecision({ ...input, draft: unchanged })).toEqual({
    kind: "clear",
  });
});

it("takes the base from the Version the dialog opened on, not from the latest", () => {
  const latest = fixtureTask({ version: 2 as never });
  const live = fixtureTask({ version: 2 as never });
  const first = fixtureTask({ version: 1 as never });
  const conflict = {
    latest,
    base: live,
    values: {} as never,
    newer: false,
    action: "save" as const,
  };
  // The refusal named Version 2; the dialog opened on Version 1: the base card reads Version 1.
  expect(conflictBase(first, conflict).base.version).toBe(1);
  expect(conflictBase(first, conflict).latest.version).toBe(2);
  // A base that is not older than the latest (a conflict some other write left standing) leaves the editor's own.
  expect(conflictBase(fixtureTask({ version: 3 as never }), conflict)).toBe(
    conflict,
  );
  expect(conflictBase(latest, conflict)).toBe(conflict);
});

it("retries a refused Skip as a Skip: the category's subtype is what tells it", () => {
  expect(seriesAction("skipOccurrence")).toBe("skip");
  expect(seriesAction("saveSeries")).toBe("save");
  expect(seriesAction("createSeries")).toBe("save");
  expect(seriesAction(undefined)).toBe("save");
});

it("limits task recurrence attach and detach controls by task status, stored rule, and lock state", () => {
  expect(canSetTaskRecurrence("open", false)).toEqual({
    attach: true,
    detach: false,
  });
  expect(canSetTaskRecurrence("snoozed", true)).toEqual({
    attach: false,
    detach: true,
  });
  expect(canSetTaskRecurrence("done", false)).toEqual({
    attach: false,
    detach: false,
  });
  expect(canSetTaskRecurrence("cancelled", true)).toEqual({
    attach: false,
    detach: false,
  });

  expect(
    recurrenceControls({
      status: "open",
      stored: false,
      locked: false,
      busy: false,
      valid: true,
    }),
  ).toEqual({
    canAttach: true,
    canDetach: false,
    attachLabel: "Repeat this task",
    detachLabel: "Stop repeating",
  });
  expect(
    recurrenceControls({
      status: "done",
      stored: false,
      locked: false,
      busy: false,
      valid: true,
    }),
  ).toEqual({
    canAttach: false,
    canDetach: false,
    attachLabel: "Repeat this task",
    detachLabel: "Stop repeating",
    note: "Only open or snoozed tasks can repeat.",
  });
  expect(
    recurrenceControls({
      status: "open",
      stored: true,
      locked: false,
      busy: false,
      valid: false,
    }).canDetach,
  ).toBe(true);
});

it("models attach and detach rule sides explicitly while keeping invalid drafts held", () => {
  const baseTask = fixtureTask({ version: 1 as never });
  const latestTask = fixtureTask({ version: 2 as never, title: "Updated" });
  const attachSides = seriesSides({
    conflict: {
      latest: latestTask,
      base: baseTask,
      values: draftValues(baseTask),
      newer: false,
      action: "attach",
    },
    openedOn: undefined,
    latestRule: undefined,
    recurrence: weekly.recurrence,
  });
  expect(attachSides.base.rule).toBeNull();
  expect(attachSides.latest.rule).toBeNull();
  expect(attachSides.draft.rule).toEqual(weekly.recurrence);

  const detachSides = seriesSides({
    conflict: {
      latest: latestTask,
      base: baseTask,
      values: draftValues(baseTask),
      newer: false,
      action: "detach",
    },
    openedOn: weekly.recurrence,
    latestRule: weekly.recurrence,
    recurrence: weekly.recurrence,
    detach: true,
  });
  expect(detachSides.draft.rule).toBeNull();
  expect(detachSides.base.rule).toEqual(weekly.recurrence);
  expect(detachSides.latest.rule).toEqual(weekly.recurrence);

  expect(resolutionHold("attach", null)).toBe("Fix the Series rule first");
  expect(resolutionHold("detach", null, true)).toBeUndefined();
});

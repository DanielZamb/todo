import {
  defaultRuleDraft,
  type Position,
  presetNames,
  type RuleDraft,
  ruleDraft,
  ruleText,
  type SeriesPreset,
  type Weekday,
  weekdayNames,
} from "@todo/client-core";
import type { SeriesRule, Task } from "@todo/contract";
import type { SeriesRecurrence } from "./commands.ts";
import { type MergeValues, valuesOf } from "./conflict-merge.ts";
import type { SeriesConflict } from "./series-recurrence.tsx";
import type { WriteState } from "./task-write.ts";

// The Series dialog's draft: the rule behind the pattern cards and the start.
// It is local to the open dialog, as in candidate 16 (recurrence-dialog.tsx:
// 59-62): it starts from the stored rule, or from the daily default, and it
// survives a refused write because the dialog stays open.
export type SeriesStart = NonNullable<Task["due_at"]>;
export type SeriesDraft = { rule: RuleDraft; start: SeriesStart | null };

// A new Series starts when the Task is scheduled, else when it is due, else
// today as a date (candidate 16, renderer.tsx:4756-4764).
export function seriesStartFor(
  task: Pick<Task, "scheduled_at" | "due_at">,
  today: string,
): SeriesStart {
  return (
    task.scheduled_at ?? task.due_at ?? { kind: "date", date: today as never }
  );
}

export function initialSeriesDraft(
  rule: SeriesRule | undefined,
  start: SeriesStart,
): SeriesDraft {
  return {
    rule: rule ? ruleDraft(rule.recurrence.rrule) : defaultRuleDraft,
    start: rule?.recurrence.dtstart ?? start,
  };
}

// A rule the presets cannot write, such as COUNT or UNTIL, is kept as it is.
export const isCustomRule = (rule: SeriesRule | undefined) =>
  rule !== undefined && ruleDraft(rule.recurrence.rrule).preset === "custom";

export type SeriesAction =
  | { type: "preset"; preset: SeriesPreset }
  | { type: "day"; day: Weekday; on: boolean }
  | { type: "dayOfMonth"; day: number }
  | { type: "position"; position: Position }
  | { type: "weekday"; weekday: Weekday }
  | { type: "start"; start: SeriesStart | null };

export function seriesReducer(
  draft: SeriesDraft,
  action: SeriesAction,
): SeriesDraft {
  const { rule } = draft;
  switch (action.type) {
    case "preset":
      return { ...draft, rule: { ...rule, preset: action.preset } };
    case "day":
      return {
        ...draft,
        rule: {
          ...rule,
          days: action.on
            ? [...rule.days, action.day]
            : rule.days.filter((day) => day !== action.day),
        },
      };
    case "dayOfMonth":
      return { ...draft, rule: { ...rule, day: action.day } };
    case "position":
      return { ...draft, rule: { ...rule, position: action.position } };
    case "weekday":
      return { ...draft, rule: { ...rule, weekday: action.weekday } };
    case "start":
      return { ...draft, start: action.start };
  }
}

export function seriesValid({ rule, start }: SeriesDraft) {
  return (
    start !== null &&
    (rule.preset !== "weekly" || rule.days.length > 0) &&
    Number.isInteger(rule.day) &&
    rule.day >= 1 &&
    rule.day <= 31
  );
}

// The recurrence the draft would write, or null while it is not a rule.
export function seriesRecurrence(
  draft: SeriesDraft,
  stored: SeriesRule | undefined,
): SeriesRecurrence | null {
  if (!seriesValid(draft) || draft.start === null) return null;
  return {
    dtstart: draft.start,
    rrule: isCustomRule(stored)
      ? (stored?.recurrence.rrule ?? "")
      : ruleText(draft.rule),
    exdate: stored?.recurrence.exdate ?? [],
  } as SeriesRecurrence;
}

export type SeriesControls = {
  patterns: boolean;
  details: boolean;
  start: boolean;
  skip: "hidden" | "disabled" | "enabled";
  save: boolean;
  saveLabel: "Create Series" | "Save Series";
  ruleLabel: "RFC 5545" | "RFC 5545 · Read only";
  note: string | null;
};

// What the dialog lets a person do. `locked` is the editor's own lock: no write
// access, a write in flight, an unknown outcome or a stale scope.
export function seriesControls({
  stored,
  custom,
  valid,
  locked,
}: {
  stored: boolean;
  custom: boolean;
  valid: boolean;
  locked: boolean;
}): SeriesControls {
  return {
    patterns: !locked && !custom,
    details: !locked,
    start: !locked && !custom,
    skip: stored ? (locked ? "disabled" : "enabled") : "hidden",
    save: !locked && !custom && valid,
    saveLabel: stored ? "Save Series" : "Create Series",
    ruleLabel: custom ? "RFC 5545 · Read only" : "RFC 5545",
    note: custom
      ? "This custom rule is preserved. Preset editing is unavailable."
      : null,
  };
}

// The inline message under the dialog, from the editor's write state.
export function seriesAlert(state: WriteState): string | undefined {
  switch (state.kind) {
    case "refused":
      return state.reason;
    case "failed":
      return state.error.message;
    case "unknown":
      return state.reason;
    case "stale_scope":
      return "The authorized scope changed. Check History before trying again.";
    default:
      return undefined;
  }
}

// The three sides the Conflict resolution view merges for a Series: the draft (the field draft and the
// rule the dialog would write; while the rule is not valid there is none, and Save resolution is held), the Version the draft started from
// (the rule the dialog opened on) and the latest accepted one (the rule stored now).
export function seriesSides({
  conflict,
  openedOn,
  latestRule,
  recurrence,
}: {
  conflict: SeriesConflict;
  openedOn: SeriesRecurrence | undefined;
  latestRule: SeriesRecurrence | undefined;
  recurrence: SeriesRecurrence | null;
}): { draft: MergeValues; base: MergeValues; latest: MergeValues } {
  return {
    draft: valuesOf(
      { ...conflict.base, ...conflict.values },
      recurrence ?? undefined,
    ),
    base: valuesOf(conflict.base, openedOn),
    latest: valuesOf(conflict.latest, latestRule),
  };
}

// The latest accepted rule the view shows is frozen with the refusal, like the Task's fields: while a newer Version
// has arrived since (`newer`) the rule the dialog last saw before it stays, and a refusal that names a newer one
// takes the stored rule again.
export const frozenRule = (
  kept: SeriesRecurrence | undefined,
  stored: SeriesRecurrence | undefined,
  newer: boolean,
) => (newer ? kept : stored);

// Inside the Series dialog Escape goes Back from the Conflict resolution view to the controls; with
// the controls showing it closes the dialog, as it does for any dialog.
export const escapeGoesBack = (resolving: boolean, reason: string) =>
  resolving && reason === "escape-key";

// Save resolution is held while the dialog's own rule is not valid (a weekly rule with no day): the person
// edited the rule, so the latest rule must not be written silently in its place. Back to the Series fixes it.
// A refused Skip carries no rule.
export const resolutionHold = (
  action: SeriesConflict["action"],
  recurrence: SeriesRecurrence | null,
) =>
  action === "save" && recurrence === null
    ? "Fix the Series rule first"
    : undefined;

// A rule as the words a conflict card shows, so the word-level highlight can mark what differs: the preset, the days of a
// weekly rule one word each, and the RFC 5545 text the dialog also shows.
export function ruleWords(rrule: string): string {
  const draft = ruleDraft(rrule);
  const days =
    draft.preset === "weekly"
      ? ` ${draft.days.map((day) => weekdayNames[day]).join(" ")}`
      : "";
  return `${presetNames[draft.preset]}${days} (${rrule})`;
}

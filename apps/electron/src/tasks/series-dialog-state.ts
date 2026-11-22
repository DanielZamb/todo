import {
  defaultRuleDraft,
  type Position,
  type RuleDraft,
  ruleDraft,
  ruleText,
  type SeriesPreset,
  type Weekday,
} from "@todo/client-core";
import type { SeriesRule, Task } from "@todo/contract";
import type { SeriesRecurrence } from "./commands.ts";
import type { ConflictRule } from "./conflict-guard.ts";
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
  | { type: "start"; start: SeriesStart | null }
  // Start from Version N: the dialog's draft becomes the latest accepted rule again.
  | { type: "restart"; draft: SeriesDraft };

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
    case "restart":
      return action.draft;
  }
}

// Start from Version N in the dialog: the editor makes that Version the base of its fields
// (and keeps the earlier ones as the reference), and the dialog's draft becomes the latest
// accepted rule again. It sends nothing: no create, save or skip goes through here.
export function restartSeries({
  conflict,
  rule,
  initial,
  dispatch,
}: {
  conflict: Pick<SeriesConflict, "startFrom">;
  rule: ConflictRule | undefined;
  initial: SeriesDraft;
  dispatch: (action: SeriesAction) => void;
}) {
  conflict.startFrom(rule);
  dispatch({ type: "restart", draft: initial });
}

// Whether the draft differs from the rule it started from.
export const seriesChanged = (draft: SeriesDraft, from: SeriesDraft) =>
  JSON.stringify(draft) !== JSON.stringify(from);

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
  conflict = false,
  pristine = false,
}: {
  stored: boolean;
  custom: boolean;
  valid: boolean;
  locked: boolean;
  // A newer accepted Version stands: the draft is kept and nothing is sent.
  conflict?: boolean;
  // Started from Version N and nothing differs from it yet: Save has nothing to send, so it
  // waits for a change instead of writing a no-op. (Before a conflict Save Series has no such
  // wait, as in candidate 16.)
  pristine?: boolean;
}): SeriesControls {
  return {
    patterns: !locked && !custom,
    details: !locked,
    start: !locked && !custom,
    skip: stored ? (locked || conflict ? "disabled" : "enabled") : "hidden",
    save: !locked && !custom && valid && !conflict && !pristine,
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

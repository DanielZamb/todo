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
import type { Task as EditorTask, SeriesRecurrence } from "./commands.ts";
import { type MergeValues, valuesOf } from "./conflict-merge.ts";
import type { SeriesConflict } from "./series-recurrence.tsx";
import { seriesInteraction } from "./task-editor-interactions.ts";
import type { ParkedRule } from "./task-editor-state.ts";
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

// Whether the draft is anything but the rule the dialog opened on (or the daily default for a new Series): what a close
// would lose. Days are a set, so the order a person toggled them in is not a difference.
export function seriesDraftDiffers(
  draft: SeriesDraft,
  openedOn: SeriesRecurrence | undefined,
  start: SeriesStart,
): boolean {
  const same = ({ rule, start }: SeriesDraft) =>
    JSON.stringify({ ...rule, days: [...rule.days].sort() }) +
    JSON.stringify(start);
  const opened = openedOn
    ? { rule: ruleDraft(openedOn.rrule), start: openedOn.dtstart }
    : { rule: defaultRuleDraft, start };
  return same(draft) !== same(opened);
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
  // A conflict stands: Save Series and Skip Occurrence look unavailable (dimmed) and a press opens the review.
  held: boolean;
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
}: {
  stored: boolean;
  custom: boolean;
  valid: boolean;
  locked: boolean;
  conflict?: boolean;
}): SeriesControls {
  return {
    patterns: !locked && !custom,
    details: !locked,
    start: !locked && !custom,
    skip: stored ? (locked ? "disabled" : "enabled") : "hidden",
    save: !locked && !custom && valid,
    held: conflict,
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
    // A refusal that names the latest accepted Task is the conflict, said by the note and the view; only one that names
    // none (the Task was deleted) is an error of its own.
    case "refused":
      return state.current ? undefined : state.reason;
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

// What the last Series write was, from the category it was filed under: a Skip is retried at the latest Version, a Save
// Series merges (the editor compared the category's subtype with the word "skip", which no Series write ever carried).
export const seriesAction = (attempt: string | undefined): "save" | "skip" =>
  attempt === seriesInteraction.skip.subtype ? "skip" : "save";

// What a close that sent nothing does with the rule draft. The L3's ruling: a draft a conflict refused is parked with the
// Task, not discarded; a close with no refusal drops it as it always did, unless the dialog was opened from a parked draft,
// which a close must not lose (it is kept as changed, or taken away once it is back to the rule it started from).
export type CloseDecision =
  | { kind: "park"; rule: ParkedRule }
  | { kind: "clear" }
  | { kind: "drop" };

export function closeDecision({
  draft,
  openedOn,
  base,
  start,
  conflict,
  fromParked,
}: {
  draft: SeriesDraft | undefined;
  openedOn: SeriesRecurrence | undefined;
  // The Task the dialog opened on: the Version the parked draft stays based on.
  base: EditorTask;
  start: SeriesStart;
  conflict: boolean;
  fromParked: boolean;
}): CloseDecision {
  if (!draft || !(conflict || fromParked)) return { kind: "drop" };
  if (seriesDraftDiffers(draft, openedOn, start))
    return { kind: "park", rule: { draft, openedOn, base } };
  return fromParked ? { kind: "clear" } : { kind: "drop" };
}

// The Task the draft started from is the one the dialog opened on (a field draft's base when one is parked). It names a
// Version older than the latest accepted one; where it does not (a conflict some other write left standing, a Task
// that has moved past it), the editor's own base stands rather than a base card that reads the latest.
export function conflictBase(
  opened: EditorTask,
  conflict: SeriesConflict,
): SeriesConflict {
  return opened.version < conflict.latest.version
    ? { ...conflict, base: opened }
    : conflict;
}

// The three sides the Conflict resolution view merges for a Series: the draft (the field draft and the
// rule the dialog would write; while the rule is not valid there is none, and Save resolution is held), the Version the draft started from
// (the rule the dialog opened on) and the latest accepted one (the rule stored now).
export function canSetTaskRecurrence(
  status: Task["status"],
  stored: boolean,
): { attach: boolean; detach: boolean } {
  const active = status === "open" || status === "snoozed";
  return {
    attach: active && !stored,
    detach: active && stored,
  };
}

export type RecurrenceActionControls = {
  canAttach: boolean;
  canDetach: boolean;
  attachLabel: string;
  detachLabel: string;
  note?: string;
};

export function recurrenceControls({
  status,
  stored,
  locked,
  busy,
  valid,
}: {
  status: Task["status"];
  stored: boolean;
  locked: boolean;
  busy: boolean;
  valid: boolean;
}): RecurrenceActionControls {
  const eligibility = canSetTaskRecurrence(status, stored);
  const note =
    status !== "open" && status !== "snoozed"
      ? "Only open or snoozed tasks can repeat."
      : undefined;
  return {
    canAttach: eligibility.attach && !locked && !busy && valid,
    canDetach: eligibility.detach && !locked && !busy,
    attachLabel: "Repeat this task",
    detachLabel: "Stop repeating",
    ...(note ? { note } : {}),
  };
}

export function seriesSides({
  conflict,
  openedOn,
  latestRule,
  recurrence,
  detach = false,
}: {
  conflict: SeriesConflict;
  openedOn: SeriesRecurrence | undefined;
  latestRule: SeriesRecurrence | undefined;
  recurrence: SeriesRecurrence | null;
  detach?: boolean;
}): { draft: MergeValues; base: MergeValues; latest: MergeValues } {
  const explicitNull =
    detach || conflict.action === "attach" || conflict.action === "detach";
  return {
    draft: valuesOf(
      { ...conflict.base, ...conflict.values },
      detach ? null : (recurrence ?? undefined),
    ),
    base: valuesOf(conflict.base, explicitNull ? (openedOn ?? null) : openedOn),
    latest: valuesOf(
      conflict.latest,
      explicitNull ? (latestRule ?? null) : latestRule,
    ),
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
  detach = false,
) =>
  (action === "save" || action === "attach") && !detach && recurrence === null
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

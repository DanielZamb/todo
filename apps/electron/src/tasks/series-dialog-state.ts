import {
  calendarDateOf,
  defaultRuleDraft,
  type Position,
  presetNames,
  type RuleDraft,
  ruleDraft,
  ruleText,
  type SeriesPreset,
  startOnDate,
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
export type SeriesDraft = {
  rule: RuleDraft;
  start: SeriesStart | null;
  exdates?: readonly SeriesStart[];
  dependsOn?: readonly EditorTask["id"][];
};

export const MAX_INITIAL_DEPENDENCIES = 13;
export const MAX_EXCLUSIONS = 1000;
export const COMMON_TIME_ZONES = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Bogota",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Tokyo",
  "Australia/Sydney",
] as const;

export function isValidTimeZone(zone: string): boolean {
  if (!/^[A-Za-z]/u.test(zone)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function isValidCalendarDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) return false;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return (
    Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date
  );
}

export function withSeriesTimeZone(
  start: SeriesStart | null,
  zone: string,
): SeriesStart | null {
  if (start === null) return null;
  if (zone === "") {
    return { kind: "date", date: calendarDateOf(start) } as SeriesStart;
  }
  if (!isValidTimeZone(zone)) return start;
  if (start.kind === "instant") {
    return { ...start, time_zone: zone } as SeriesStart;
  }
  const target = Date.parse(`${start.date}T09:00:00Z`);
  const wall = (ms: number) => {
    const parts = new Map(
      new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
        .formatToParts(new Date(ms))
        .map(({ type, value }) => [type, value]),
    );
    return Date.UTC(
      Number(parts.get("year")),
      Number(parts.get("month")) - 1,
      Number(parts.get("day")),
      Number(parts.get("hour")),
      Number(parts.get("minute")),
      Number(parts.get("second")),
    );
  };
  let utc = target;
  for (let pass = 0; pass < 2; pass++) utc = target - (wall(utc) - utc);
  return {
    kind: "instant",
    utc: new Date(utc).toISOString().replace(".000Z", "Z"),
    time_zone: zone,
  } as SeriesStart;
}

export function addExclusionDate(
  exdates: readonly SeriesStart[],
  date: string,
  start: SeriesStart | null,
): readonly SeriesStart[] {
  if (!isValidCalendarDate(date) || exdates.length >= MAX_EXCLUSIONS) {
    return exdates;
  }
  if (exdates.some((item) => calendarDateOf(item) === date)) {
    return exdates;
  }
  const entry = start
    ? (startOnDate(start, date) as SeriesStart)
    : ({ kind: "date", date } as SeriesStart);
  return [...exdates, entry];
}

export function removeExclusionAt(
  exdates: readonly SeriesStart[],
  index: number,
): readonly SeriesStart[] {
  if (index < 0 || index >= exdates.length) return exdates;
  return exdates.filter((_, itemIndex) => itemIndex !== index);
}

export function alignExclusionsToStart(
  exdates: readonly SeriesStart[],
  start: SeriesStart | null,
): readonly SeriesStart[] {
  if (start === null || exdates.length === 0) return exdates;
  return exdates.map(
    (item) => startOnDate(start, calendarDateOf(item)) as SeriesStart,
  );
}

export function toggleInitialDependency(
  dependsOn: readonly EditorTask["id"][],
  taskId: EditorTask["id"],
): readonly EditorTask["id"][] {
  if (dependsOn.includes(taskId)) {
    return dependsOn.filter((id) => id !== taskId);
  }
  if (dependsOn.length >= MAX_INITIAL_DEPENDENCIES) return dependsOn;
  return [...dependsOn, taskId];
}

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
  const exdates = rule?.recurrence.exdate;
  return {
    rule: rule ? ruleDraft(rule.recurrence.rrule) : defaultRuleDraft,
    start: rule?.recurrence.dtstart ?? start,
    ...(exdates && exdates.length > 0 ? { exdates } : {}),
  };
}

// Whether the draft is anything but the rule the dialog opened on (or the daily default for a new Series): what a close
// would lose. Days are a set, so the order a person toggled them in is not a difference.
export function seriesDraftDiffers(
  draft: SeriesDraft,
  openedOn: SeriesRecurrence | undefined,
  start: SeriesStart,
): boolean {
  const same = (
    item: SeriesDraft,
    exdates: readonly SeriesStart[],
    dependsOn: readonly EditorTask["id"][],
  ) =>
    JSON.stringify({
      rule: { ...item.rule, days: [...item.rule.days].sort() },
      start: item.start,
      exdates,
      dependsOn: [...dependsOn].sort(),
    });
  const openedExdates = openedOn?.exdate ?? [];
  const draftExdates = draft.exdates ?? openedExdates;
  const opened = openedOn
    ? { rule: ruleDraft(openedOn.rrule), start: openedOn.dtstart }
    : { rule: defaultRuleDraft, start };
  return (
    same(draft, draftExdates, draft.dependsOn ?? []) !==
    same(opened, openedExdates, [])
  );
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
  | { type: "timeZone"; timeZone: string }
  | { type: "addExclusion"; date: string }
  | { type: "removeExclusion"; index: number }
  | { type: "toggleDependency"; taskId: EditorTask["id"] };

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
      return {
        ...draft,
        start: action.start,
        ...(draft.exdates !== undefined
          ? { exdates: alignExclusionsToStart(draft.exdates, action.start) }
          : {}),
      };
    case "timeZone": {
      const nextStart = withSeriesTimeZone(draft.start, action.timeZone);
      return {
        ...draft,
        start: nextStart,
        ...(draft.exdates !== undefined
          ? { exdates: alignExclusionsToStart(draft.exdates, nextStart) }
          : {}),
      };
    }
    case "addExclusion":
      return {
        ...draft,
        exdates: addExclusionDate(
          draft.exdates ?? [],
          action.date,
          draft.start,
        ),
      };
    case "removeExclusion":
      return {
        ...draft,
        exdates: removeExclusionAt(draft.exdates ?? [], action.index),
      };
    case "toggleDependency":
      return {
        ...draft,
        dependsOn: toggleInitialDependency(
          draft.dependsOn ?? [],
          action.taskId,
        ),
      };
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
  const rawExdates = draft.exdates ?? stored?.recurrence.exdate ?? [];
  return {
    dtstart: draft.start,
    rrule: isCustomRule(stored)
      ? (stored?.recurrence.rrule ?? "")
      : ruleText(draft.rule),
    exdate: alignExclusionsToStart(rawExdates, draft.start),
  } as SeriesRecurrence;
}

export type SeriesDialogMode = "create" | "edit" | "attach";

export type SeriesControls = {
  patterns: boolean;
  details: boolean;
  start: boolean;
  skip: "hidden" | "disabled" | "enabled";
  save: boolean;
  // A conflict stands: Save Series and Skip Occurrence look unavailable (dimmed) and a press opens the review.
  held: boolean;
  saveLabel: "Create Series" | "Save Series" | "Repeat this task";
  ruleLabel: "RFC 5545" | "RFC 5545 · Read only";
  note: string | null;
};

// What the dialog lets a person do. `locked` is the editor's own lock: no write
// access, a write in flight, an unknown outcome or a stale scope.
export function seriesControls({
  stored,
  mode = stored ? "edit" : "create",
  taskStatus = "open",
  custom,
  valid,
  locked,
  conflict = false,
}: {
  stored: boolean;
  mode?: SeriesDialogMode;
  taskStatus?: Task["status"];
  custom: boolean;
  valid: boolean;
  locked: boolean;
  conflict?: boolean;
}): SeriesControls {
  const attachAllowed =
    mode !== "attach" || taskStatus === "open" || taskStatus === "snoozed";
  return {
    patterns: !locked && !custom,
    details: !locked,
    start: !locked && !custom,
    skip: stored ? (locked ? "disabled" : "enabled") : "hidden",
    save: !locked && !custom && valid && attachAllowed,
    held: conflict,
    saveLabel: stored
      ? "Save Series"
      : mode === "attach"
        ? "Repeat this task"
        : "Create Series",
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

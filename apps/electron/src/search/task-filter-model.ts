import {
  formatTaskPredicate,
  parseTaskFilter,
  type TaskPredicate,
} from "@todo/client-core";
import type { Token } from "@ui-sdk/react/token-input";
import { filterChip } from "./search-input.ts";

export type FilterChipTone = "important" | "primary" | "blocked" | "neutral";
export type FilterPriority = "P1" | "P2" | "P3" | "P4";
export type FilterStatus = "open" | "closed" | "done" | "cancelled" | "snoozed";
export type Weekday =
  | "sunday"
  | "monday"
  | "tuesday"
  | "wednesday"
  | "thursday"
  | "friday"
  | "saturday";

export type DateFilterState =
  | { readonly kind: "any" }
  | { readonly kind: "today" }
  | { readonly kind: "tomorrow" }
  | { readonly kind: "weekday"; readonly weekday: Weekday }
  | { readonly kind: "date"; readonly date: string }
  | { readonly kind: "none" };

export type TaskFilterModalDraft = {
  readonly status: FilterStatus | "";
  readonly priority: FilterPriority | "";
  readonly energy: "" | "1" | "2" | "3" | "4" | "5" | "none";
  readonly readiness: "" | "ready" | "blocked";
  readonly projectId: string | null;
  readonly tagIds: readonly string[];
  readonly due: DateFilterState;
  readonly scheduled: DateFilterState;
  readonly estimate: string;
  readonly attachment: string;
  readonly prefix: string;
  readonly extraTokens: readonly Token[];
};

export type ActiveFilterChip = {
  readonly key: string;
  readonly label: string;
  readonly tone: FilterChipTone;
  readonly remove: (draft: TaskFilterModalDraft) => TaskFilterModalDraft;
};

export const EMPTY_FILTER_DRAFT: TaskFilterModalDraft = {
  status: "",
  priority: "",
  energy: "",
  readiness: "",
  projectId: null,
  tagIds: [],
  due: { kind: "any" },
  scheduled: { kind: "any" },
  estimate: "",
  attachment: "",
  prefix: "",
  extraTokens: [],
};

export const PRIORITY_MEANINGS: ReadonlyArray<
  readonly [FilterPriority, string]
> = [
  ["P1", "Do first"],
  ["P2", "Do soon"],
  ["P3", "When there is room"],
  ["P4", "Someday"],
];

export const ENERGY_MEANINGS = [
  "Light",
  "Easy",
  "Steady",
  "Hard",
  "Heavy",
] as const;

export const WEEKDAY_NAMES: readonly Weekday[] = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

export type CountedFilterItem = {
  readonly id: string;
  readonly name: string;
  readonly open_task_count?: number;
};

const isoPattern = /^\d{4}-\d{2}-\d{2}$/;
const prefixPattern = /^[0-9a-f-]{1,36}$/i;
const estimatePattern = /^[1-9][0-9]*$/;

export function filterChipTone(word: string): FilterChipTone {
  const lower = word.trim().toLowerCase();
  if (lower === "p1" || lower === "due:today" || lower === "today")
    return "important";
  if (lower === "blocked") return "blocked";
  if (
    lower === "ready" ||
    /^e[1-5]$/.test(lower) ||
    lower.startsWith("#") ||
    lower.startsWith("tag-id:")
  )
    return "primary";
  return "neutral";
}

export function isoTodayLocal(now = new Date()): string {
  return now.toLocaleDateString("en-CA");
}

export function addDaysIso(baseIso: string, days: number): string {
  const anchor = new Date(`${baseIso}T12:00:00Z`);
  anchor.setUTCDate(anchor.getUTCDate() + days);
  return anchor.toISOString().slice(0, 10);
}

export function nextWeekdayIso(weekdayIndex: number, todayIso: string): string {
  const anchor = new Date(`${todayIso}T12:00:00Z`);
  const diff = (weekdayIndex - anchor.getUTCDay() + 7) % 7;
  return addDaysIso(todayIso, diff);
}

export function formatShortDay(isoDate: string): string {
  if (!isoPattern.test(isoDate)) return isoDate;
  return new Date(`${isoDate}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function dateStateFromPredicate(
  day: Extract<TaskPredicate, { kind: "Due" }>["day"],
): DateFilterState {
  switch (day.kind) {
    case "missing":
      return { kind: "none" };
    case "today":
      return { kind: "today" };
    case "tomorrow":
      return { kind: "tomorrow" };
    case "weekday":
      return { kind: "weekday", weekday: day.weekday };
    case "date":
      return { kind: "date", date: day.day };
  }
}

function datePredicateDay(
  state: Exclude<DateFilterState, { kind: "any" }>,
): Extract<TaskPredicate, { kind: "Due" }>["day"] {
  switch (state.kind) {
    case "none":
      return { kind: "missing" };
    case "today":
      return { kind: "today" };
    case "tomorrow":
      return { kind: "tomorrow" };
    case "weekday":
      return { kind: "weekday", weekday: state.weekday };
    case "date":
      return { kind: "date", day: state.date as never };
  }
}

function dateChipLabel(
  prefix: "Due" | "Scheduled",
  state: Exclude<DateFilterState, { kind: "any" }>,
): string {
  switch (state.kind) {
    case "none":
      return prefix === "Due" ? "No due date" : "Not scheduled";
    case "today":
      return `${prefix} today`;
    case "tomorrow":
      return `${prefix} tomorrow`;
    case "weekday":
      return `${prefix} ${state.weekday[0]?.toUpperCase()}${state.weekday.slice(1)}`;
    case "date":
      return state.date
        ? `${prefix} ${formatShortDay(state.date)}`
        : `${prefix} on date`;
  }
}

function isSimpleValidDate(value: string): boolean {
  if (!isoPattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value)
  );
}

export function tokensToFilterDraft(
  chips: readonly Token[],
  projects: readonly CountedFilterItem[],
  tags: readonly CountedFilterItem[],
  planning: boolean,
): TaskFilterModalDraft {
  let draft: TaskFilterModalDraft = { ...EMPTY_FILTER_DRAFT };
  const tagSet = new Set<string>();
  const extraTokens: Token[] = [];

  for (const token of chips) {
    const parsed = parseTaskFilter(token.value);
    if (!parsed.ok || parsed.filter.predicates.length !== 1) {
      extraTokens.push(token);
      continue;
    }
    const predicate = parsed.filter.predicates[0];
    if (!predicate) continue;
    switch (predicate.kind) {
      case "Status":
        if (!planning) draft = { ...draft, status: predicate.status };
        break;
      case "Priority":
        draft = { ...draft, priority: predicate.priority };
        break;
      case "Energy":
        if (predicate.number.kind === "missing")
          draft = { ...draft, energy: "none" };
        else if (predicate.number.kind === "equal")
          draft = {
            ...draft,
            energy: String(
              predicate.number.value,
            ) as TaskFilterModalDraft["energy"],
          };
        else extraTokens.push(token);
        break;
      case "Ready":
        draft = { ...draft, readiness: "ready" };
        break;
      case "Blocked":
        draft = { ...draft, readiness: "blocked" };
        break;
      case "ProjectId":
        draft = { ...draft, projectId: predicate.id };
        break;
      case "ProjectName": {
        const match = projects.find(
          (entry) => entry.name.toLowerCase() === predicate.name.toLowerCase(),
        );
        if (match) draft = { ...draft, projectId: match.id };
        else extraTokens.push(token);
        break;
      }
      case "TagId":
        tagSet.add(predicate.id);
        break;
      case "TagName": {
        const match = tags.find(
          (entry) => entry.name.toLowerCase() === predicate.name.toLowerCase(),
        );
        if (match) tagSet.add(match.id);
        else extraTokens.push(token);
        break;
      }
      case "Due":
        draft = { ...draft, due: dateStateFromPredicate(predicate.day) };
        break;
      case "Scheduled":
        draft = { ...draft, scheduled: dateStateFromPredicate(predicate.day) };
        break;
      case "Estimate":
        if (predicate.number.kind === "missing")
          draft = { ...draft, estimate: "none" };
        else if (predicate.number.kind === "equal")
          draft = { ...draft, estimate: predicate.number.value };
        else extraTokens.push(token);
        break;
      case "Attachment":
        draft = { ...draft, attachment: predicate.substring };
        break;
      case "IdPrefix":
        draft = { ...draft, prefix: predicate.prefix };
        break;
    }
  }
  return {
    ...draft,
    tagIds: [...tagSet],
    extraTokens,
  };
}

export function validateFilterDraft(draft: TaskFilterModalDraft):
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly field: "prefix" | "estimate" | "date";
      readonly message: string;
    } {
  if (draft.prefix && !prefixPattern.test(draft.prefix)) {
    return {
      ok: false,
      field: "prefix",
      message: "Id starts with accepts 1 to 36 hex digits or hyphens.",
    };
  }
  if (
    draft.estimate &&
    draft.estimate !== "none" &&
    !estimatePattern.test(draft.estimate)
  ) {
    return {
      ok: false,
      field: "estimate",
      message: "Estimate must be a positive whole number of minutes.",
    };
  }
  if (
    (draft.due.kind === "date" && !isSimpleValidDate(draft.due.date)) ||
    (draft.scheduled.kind === "date" &&
      !isSimpleValidDate(draft.scheduled.date))
  ) {
    return {
      ok: false,
      field: "date",
      message: "Enter or choose a valid YYYY-MM-DD date.",
    };
  }
  return { ok: true };
}

export function filterDraftToTokens(
  draft: TaskFilterModalDraft,
  projects: readonly CountedFilterItem[],
  tags: readonly CountedFilterItem[],
  planning: boolean,
): readonly Token[] {
  const out: Token[] = [...draft.extraTokens];
  if (!planning && draft.status) {
    const word = formatTaskPredicate({
      kind: "Status",
      status: draft.status,
    });
    const label = `${draft.status[0]?.toUpperCase()}${draft.status.slice(1)}`;
    out.push(filterChip(word, label));
  }
  if (draft.priority) {
    const word = formatTaskPredicate({
      kind: "Priority",
      priority: draft.priority,
    });
    out.push(filterChip(word, draft.priority));
  }
  if (draft.energy) {
    const predicate: TaskPredicate =
      draft.energy === "none"
        ? { kind: "Energy", number: { kind: "missing" } }
        : {
            kind: "Energy",
            number: {
              kind: "equal",
              value: Number(draft.energy) as 1 | 2 | 3 | 4 | 5,
            },
          };
    out.push(
      filterChip(
        formatTaskPredicate(predicate),
        draft.energy === "none" ? "No Energy" : `Energy ${draft.energy}`,
      ),
    );
  }
  if (draft.readiness === "ready") {
    out.push(filterChip(formatTaskPredicate({ kind: "Ready" }), "Ready now"));
  } else if (draft.readiness === "blocked") {
    out.push(filterChip(formatTaskPredicate({ kind: "Blocked" }), "Blocked"));
  }
  if (draft.projectId) {
    const name =
      projects.find((entry) => entry.id === draft.projectId)?.name ??
      draft.projectId;
    out.push(
      filterChip(
        formatTaskPredicate({
          kind: "ProjectId",
          id: draft.projectId as never,
        }),
        name,
      ),
    );
  }
  if (draft.due.kind !== "any") {
    const word = formatTaskPredicate({
      kind: "Due",
      day: datePredicateDay(draft.due),
    });
    out.push(filterChip(word, dateChipLabel("Due", draft.due)));
  }
  for (const tagId of draft.tagIds) {
    const name = tags.find((entry) => entry.id === tagId)?.name ?? tagId;
    out.push(
      filterChip(
        formatTaskPredicate({ kind: "TagId", id: tagId as never }),
        `#${name}`,
      ),
    );
  }
  if (draft.scheduled.kind !== "any") {
    const word = formatTaskPredicate({
      kind: "Scheduled",
      day: datePredicateDay(draft.scheduled),
    });
    out.push(filterChip(word, dateChipLabel("Scheduled", draft.scheduled)));
  }
  if (draft.estimate) {
    const predicate: TaskPredicate =
      draft.estimate === "none"
        ? { kind: "Estimate", number: { kind: "missing" } }
        : {
            kind: "Estimate",
            number: { kind: "equal", value: draft.estimate as never },
          };
    out.push(
      filterChip(
        formatTaskPredicate(predicate),
        draft.estimate === "none" ? "No estimate" : `${draft.estimate} min`,
      ),
    );
  }
  if (draft.attachment) {
    out.push(
      filterChip(
        formatTaskPredicate({
          kind: "Attachment",
          substring: draft.attachment,
        }),
        `Attachment: ${draft.attachment}`,
      ),
    );
  }
  if (draft.prefix) {
    out.push(
      filterChip(
        formatTaskPredicate({
          kind: "IdPrefix",
          prefix: draft.prefix as never,
        }),
        `Id ${draft.prefix}…`,
      ),
    );
  }
  return out;
}

export function advancedFilterCount(
  draft: TaskFilterModalDraft,
  planning: boolean,
): number {
  const advancedStatus =
    !planning &&
    draft.status !== "" &&
    draft.status !== "open" &&
    draft.status !== "closed";
  return [
    draft.tagIds.length > 0,
    draft.scheduled.kind !== "any",
    advancedStatus,
    draft.estimate !== "",
    draft.attachment !== "",
    draft.prefix !== "",
  ].filter(Boolean).length;
}

export function activeFilterChips(
  draft: TaskFilterModalDraft,
  projects: readonly CountedFilterItem[],
  tags: readonly CountedFilterItem[],
  planning: boolean,
): readonly ActiveFilterChip[] {
  const chips: ActiveFilterChip[] = [];
  if (!planning && draft.status) {
    chips.push({
      key: "status",
      label: `${draft.status[0]?.toUpperCase()}${draft.status.slice(1)}`,
      tone: "neutral",
      remove: (current) => ({ ...current, status: "" }),
    });
  }
  if (draft.priority) {
    chips.push({
      key: "priority",
      label: draft.priority,
      tone: draft.priority === "P1" ? "important" : "neutral",
      remove: (current) => ({ ...current, priority: "" }),
    });
  }
  if (draft.energy) {
    chips.push({
      key: "energy",
      label: draft.energy === "none" ? "No Energy" : `Energy ${draft.energy}`,
      tone: draft.energy === "none" ? "neutral" : "primary",
      remove: (current) => ({ ...current, energy: "" }),
    });
  }
  if (draft.readiness) {
    chips.push({
      key: "deps",
      label: draft.readiness === "ready" ? "Ready now" : "Blocked",
      tone: draft.readiness === "blocked" ? "blocked" : "primary",
      remove: (current) => ({ ...current, readiness: "" }),
    });
  }
  if (draft.projectId) {
    const name =
      projects.find((entry) => entry.id === draft.projectId)?.name ?? "Project";
    chips.push({
      key: "project",
      label: name,
      tone: "neutral",
      remove: (current) => ({ ...current, projectId: null }),
    });
  }
  if (draft.due.kind !== "any") {
    chips.push({
      key: "due",
      label: dateChipLabel("Due", draft.due),
      tone: draft.due.kind === "today" ? "important" : "neutral",
      remove: (current) => ({ ...current, due: { kind: "any" } }),
    });
  }
  for (const tagId of draft.tagIds) {
    const name = tags.find((entry) => entry.id === tagId)?.name ?? "Tag";
    chips.push({
      key: `tag:${tagId}`,
      label: `#${name}`,
      tone: "primary",
      remove: (current) => ({
        ...current,
        tagIds: current.tagIds.filter((id) => id !== tagId),
      }),
    });
  }
  if (draft.scheduled.kind !== "any") {
    chips.push({
      key: "scheduled",
      label: dateChipLabel("Scheduled", draft.scheduled),
      tone: "neutral",
      remove: (current) => ({ ...current, scheduled: { kind: "any" } }),
    });
  }
  if (draft.estimate) {
    chips.push({
      key: "estimate",
      label:
        draft.estimate === "none" ? "No estimate" : `${draft.estimate} min`,
      tone: "neutral",
      remove: (current) => ({ ...current, estimate: "" }),
    });
  }
  if (draft.attachment) {
    chips.push({
      key: "attachment",
      label: `Attachment: ${draft.attachment}`,
      tone: "neutral",
      remove: (current) => ({ ...current, attachment: "" }),
    });
  }
  if (draft.prefix) {
    chips.push({
      key: "prefix",
      label: `Id ${draft.prefix}…`,
      tone: "neutral",
      remove: (current) => ({ ...current, prefix: "" }),
    });
  }
  if (draft.extraTokens.length > 0) {
    for (const extra of draft.extraTokens) {
      chips.push({
        key: `extra:${extra.id ?? extra.value}`,
        label: extra.label,
        tone: filterChipTone(extra.value),
        remove: (current) => ({
          ...current,
          extraTokens: current.extraTokens.filter((entry) => entry !== extra),
        }),
      });
    }
  }
  return chips;
}

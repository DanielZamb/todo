import { parseTaskFilter } from "@todo/client-core";
import { filterChip } from "./search-input.ts";
import {
  addDaysIso,
  type CountedFilterItem,
  ENERGY_MEANINGS,
  filterDraftToTokens,
  formatShortDay,
  nextWeekdayIso,
  PRIORITY_MEANINGS,
  type TaskFilterModalDraft,
  tokensToFilterDraft,
  WEEKDAY_NAMES,
} from "./task-filter-model.ts";

export type FilterSuggestion = {
  readonly key: string;
  readonly group: string;
  readonly label: string;
  readonly hint: string;
  readonly terms: readonly string[];
  readonly apply: (draft: TaskFilterModalDraft) => TaskFilterModalDraft;
};

export function buildFilterSuggestions(
  projects: readonly CountedFilterItem[],
  tags: readonly CountedFilterItem[],
  planning: boolean,
  todayIso: string,
): readonly FilterSuggestion[] {
  const tomorrowIso = addDaysIso(todayIso, 1);
  return [
    ...(planning
      ? []
      : (
          [
            ["open", "Open", ["open", "s:open", "status open", "todo"]],
            ["closed", "Closed", ["closed", "s:closed", "status closed"]],
            ["done", "Done", ["done", "s:done", "complete"]],
            ["cancelled", "Cancelled", ["cancelled", "s:cancelled"]],
            ["snoozed", "Snoozed", ["snoozed", "s:snoozed"]],
          ] as const
        ).map(([status, label, terms]) => ({
          key: `status:${status}`,
          group: "Status",
          label,
          hint: "Status",
          terms,
          apply: (draft: TaskFilterModalDraft): TaskFilterModalDraft => ({
            ...draft,
            status,
          }),
        }))),
    ...PRIORITY_MEANINGS.map(([value, meaning]) => ({
      key: `priority:${value}`,
      group: "Priority",
      label: value,
      hint: meaning,
      terms: [
        value.toLowerCase(),
        `priority ${value.slice(1)}`,
        meaning.toLowerCase(),
      ],
      apply: (draft: TaskFilterModalDraft): TaskFilterModalDraft => ({
        ...draft,
        priority: value,
      }),
    })),
    ...ENERGY_MEANINGS.map((meaning, index) => {
      const value = String(index + 1) as TaskFilterModalDraft["energy"];
      return {
        key: `energy:${index + 1}`,
        group: "Energy",
        label: `Energy ${index + 1}`,
        hint: meaning,
        terms: [`e${index + 1}`, `energy ${index + 1}`, meaning.toLowerCase()],
        apply: (draft: TaskFilterModalDraft): TaskFilterModalDraft => ({
          ...draft,
          energy: value,
        }),
      };
    }),
    {
      key: "energy:none",
      group: "Energy",
      label: "No Energy",
      hint: "Energy is empty",
      terms: ["e:none", "no energy"],
      apply: (draft) => ({ ...draft, energy: "none" }),
    },
    {
      key: "deps:ready",
      group: "Dependencies",
      label: "Ready now",
      hint: "Nothing open blocks it",
      terms: ["ready", "unblocked", "free"],
      apply: (draft) => ({ ...draft, readiness: "ready" }),
    },
    {
      key: "deps:blocked",
      group: "Dependencies",
      label: "Blocked",
      hint: "Waits on other Tasks",
      terms: ["blocked", "waiting", "deps"],
      apply: (draft) => ({ ...draft, readiness: "blocked" }),
    },
    ...projects.map((entry) => ({
      key: `project:${entry.id}`,
      group: "Project",
      label: entry.name,
      hint: `${entry.open_task_count ?? 0} open`,
      terms: [`@${entry.name.toLowerCase()}`, entry.name.toLowerCase()],
      apply: (draft: TaskFilterModalDraft): TaskFilterModalDraft => ({
        ...draft,
        projectId: entry.id,
      }),
    })),
    ...tags.map((entry) => ({
      key: `tag:${entry.id}`,
      group: "Tag",
      label: `#${entry.name}`,
      hint: `${entry.open_task_count ?? 0} open`,
      terms: [`#${entry.name.toLowerCase()}`, entry.name.toLowerCase()],
      apply: (draft: TaskFilterModalDraft): TaskFilterModalDraft => ({
        ...draft,
        tagIds: draft.tagIds.includes(entry.id)
          ? draft.tagIds
          : [...draft.tagIds, entry.id],
      }),
    })),
    {
      key: "due:today",
      group: "Due",
      label: "Due today",
      hint: formatShortDay(todayIso),
      terms: ["today", "due today", "due:today"],
      apply: (draft) => ({ ...draft, due: { kind: "today" } }),
    },
    {
      key: "due:tomorrow",
      group: "Due",
      label: "Due tomorrow",
      hint: formatShortDay(tomorrowIso),
      terms: ["tomorrow", "due tomorrow", "due:tomorrow"],
      apply: (draft) => ({ ...draft, due: { kind: "tomorrow" } }),
    },
    ...WEEKDAY_NAMES.map((name, index) => ({
      key: `due:${name}`,
      group: "Due",
      label: `Due ${name[0]?.toUpperCase()}${name.slice(1)}`,
      hint: formatShortDay(nextWeekdayIso(index, todayIso)),
      terms: [
        name,
        name.slice(0, 3),
        `due ${name.slice(0, 3)}`,
        `due:${name.slice(0, 3)}`,
      ],
      apply: (draft: TaskFilterModalDraft): TaskFilterModalDraft => ({
        ...draft,
        due: { kind: "weekday", weekday: name },
      }),
    })),
    ...WEEKDAY_NAMES.map((name, index) => ({
      key: `scheduled:${name}`,
      group: "Scheduled",
      label: `Scheduled ${name[0]?.toUpperCase()}${name.slice(1)}`,
      hint: formatShortDay(nextWeekdayIso(index, todayIso)),
      terms: [`sch:${name.slice(0, 3)}`, `sch ${name.slice(0, 3)}`],
      apply: (draft: TaskFilterModalDraft): TaskFilterModalDraft => ({
        ...draft,
        scheduled: { kind: "weekday", weekday: name },
      }),
    })),
    {
      key: "due:none",
      group: "Due",
      label: "No due date",
      hint: "Due is empty",
      terms: ["no due", "due:none", "undated"],
      apply: (draft) => ({ ...draft, due: { kind: "none" } }),
    },
  ];
}

export function splitFilterQueryWords(query: string): readonly string[] {
  return [...query.matchAll(/(?:[@#]|attachment:)?"[^"]*"?|\S+/gu)].map(
    (match) => match[0],
  );
}

const normalizeWord = (text: string) =>
  text.toLowerCase().replace(/"/gu, "").trim();

export function matchFilterSuggestions(
  suggestions: readonly FilterSuggestion[],
  query: string,
): readonly FilterSuggestion[] {
  const words = splitFilterQueryWords(query);
  const last = words.at(-1) ?? "";
  const primaryText = normalizeWord(query.trim().includes(" ") ? query : last);
  const fallbackText = normalizeWord(last);

  const matchOne = (text: string) => {
    if (!text) return [];
    const exact = suggestions.filter((entry) => entry.terms.includes(text));
    const prefix = suggestions.filter(
      (entry) =>
        !exact.includes(entry) &&
        entry.terms.some((term) => term.startsWith(text)),
    );
    return [...exact, ...prefix].slice(0, 7);
  };

  const found = matchOne(primaryText);
  return found.length > 0 ? found : matchOne(fallbackText);
}

export function applyTypedFilterWords(
  draft: TaskFilterModalDraft,
  query: string,
  suggestions: readonly FilterSuggestion[],
  projects: readonly CountedFilterItem[],
  tags: readonly CountedFilterItem[],
  planning: boolean,
): {
  readonly draft: TaskFilterModalDraft;
  readonly unmatched: readonly string[];
} {
  const words = splitFilterQueryWords(query);
  let nextDraft = draft;
  const unmatched: string[] = [];

  for (const word of words) {
    const suggestion = matchFilterSuggestions(suggestions, word)[0];
    if (suggestion) {
      nextDraft = suggestion.apply(nextDraft);
      continue;
    }
    const parsed = parseTaskFilter(word);
    if (parsed.ok && parsed.filter.predicates.length === 1) {
      const merged = [
        ...filterDraftToTokens(nextDraft, projects, tags, planning),
        filterChip(word),
      ];
      nextDraft = tokensToFilterDraft(merged, projects, tags, planning);
    } else {
      unmatched.push(word);
    }
  }

  return { draft: nextDraft, unmatched };
}

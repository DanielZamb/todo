import { expect, it } from "@effect/vitest";
import { filterChip } from "./search-input.ts";
import {
  activeFilterChips,
  advancedFilterCount,
  EMPTY_FILTER_DRAFT,
  filterChipTone,
  filterDraftToTokens,
  tokensToFilterDraft,
  validateFilterDraft,
} from "./task-filter-model.ts";
import {
  applyTypedFilterWords,
  buildFilterSuggestions,
  matchFilterSuggestions,
} from "./task-filter-suggestions.ts";

const projects = [
  { id: "p-1", name: "Launch", open_task_count: 5 },
  { id: "p-2", name: "Ops", open_task_count: 2 },
];
const tags = [
  { id: "t-1", name: "ops", open_task_count: 3 },
  { id: "t-2", name: "web", open_task_count: 1 },
];

it("round-trips all 11 filter dimensions between tokens and draft while locking planning status", () => {
  const tokens = [
    filterChip("s:closed", "Closed"),
    filterChip("p1", "P1"),
    filterChip("e5", "Energy 5"),
    filterChip("blocked", "Blocked"),
    filterChip("project-id:p-1", "Launch"),
    filterChip("due:today", "Due today"),
    filterChip("tag-id:t-1", "#ops"),
    filterChip("tag-id:t-2", "#web"),
    filterChip("sch:2026-12-04", "Scheduled Fri, Dec 4"),
    filterChip("est=45", "45 min"),
    filterChip("attachment:spec.pdf", "Attachment: spec.pdf"),
    filterChip("id:abc1", "Id abc1…"),
  ];
  const draft = tokensToFilterDraft(tokens, projects, tags, false);
  expect(draft.status).toBe("closed");
  expect(draft.priority).toBe("P1");
  expect(draft.energy).toBe("5");
  expect(draft.readiness).toBe("blocked");
  expect(draft.projectId).toBe("p-1");
  expect(draft.due).toEqual({ kind: "today" });
  expect(draft.tagIds).toEqual(["t-1", "t-2"]);
  expect(draft.scheduled).toEqual({ kind: "date", date: "2026-12-04" });
  expect(draft.estimate).toBe("45");
  expect(draft.attachment).toBe("spec.pdf");
  expect(draft.prefix).toBe("abc1");
  expect(advancedFilterCount(draft, false)).toBe(5);

  const reemitted = filterDraftToTokens(draft, projects, tags, false);
  expect(reemitted.map((token) => token.value)).toEqual(
    tokens.map((token) => token.value),
  );

  const planningDraft = tokensToFilterDraft(tokens, projects, tags, true);
  expect(planningDraft.status).toBe("");
  const planningTokens = filterDraftToTokens(
    { ...draft, status: "closed" },
    projects,
    tags,
    true,
  );
  expect(planningTokens.some((token) => token.value.startsWith("s:"))).toBe(
    false,
  );
});

it("assigns purple important tone to P1 and Due today and validates IdPrefix, estimate, and date", () => {
  expect(filterChipTone("p1")).toBe("important");
  expect(filterChipTone("due:today")).toBe("important");
  expect(filterChipTone("today")).toBe("important");
  expect(filterChipTone("blocked")).toBe("blocked");
  expect(filterChipTone("e4")).toBe("primary");
  expect(filterChipTone("ready")).toBe("primary");
  expect(filterChipTone("#ops")).toBe("primary");
  expect(filterChipTone("p2")).toBe("neutral");

  const active = activeFilterChips(
    { ...EMPTY_FILTER_DRAFT, priority: "P1", readiness: "blocked" },
    projects,
    tags,
    false,
  );
  expect(active.map((entry) => [entry.label, entry.tone])).toEqual([
    ["P1", "important"],
    ["Blocked", "blocked"],
  ]);

  expect(validateFilterDraft(EMPTY_FILTER_DRAFT)).toEqual({ ok: true });
  expect(
    validateFilterDraft({ ...EMPTY_FILTER_DRAFT, prefix: "not-hex!" }),
  ).toMatchObject({ ok: false, field: "prefix" });
  expect(
    validateFilterDraft({ ...EMPTY_FILTER_DRAFT, estimate: "0" }),
  ).toMatchObject({ ok: false, field: "estimate" });
  expect(
    validateFilterDraft({
      ...EMPTY_FILTER_DRAFT,
      due: { kind: "date", date: "" },
    }),
  ).toMatchObject({ ok: false, field: "date" });
});

it("matches typed words, supports multi-word apply, and retains unmatched words", () => {
  const suggestions = buildFilterSuggestions(
    projects,
    tags,
    false,
    "2026-11-24",
  );
  expect(matchFilterSuggestions(suggestions, "p1")[0]?.label).toBe("P1");
  expect(matchFilterSuggestions(suggestions, "heavy")[0]?.label).toBe(
    "Energy 5",
  );
  expect(matchFilterSuggestions(suggestions, "blocked")[0]?.label).toBe(
    "Blocked",
  );
  expect(matchFilterSuggestions(suggestions, "@launch")[0]?.label).toBe(
    "Launch",
  );
  expect(matchFilterSuggestions(suggestions, "#ops")[0]?.label).toBe("#ops");
  expect(matchFilterSuggestions(suggestions, "fri")[0]?.label).toBe(
    "Due Friday",
  );
  expect(matchFilterSuggestions(suggestions, "sch:fri")[0]?.label).toBe(
    "Scheduled Friday",
  );
  expect(matchFilterSuggestions(suggestions, "s:open")[0]?.label).toBe("Open");

  const applied = applyTypedFilterWords(
    EMPTY_FILTER_DRAFT,
    "p1 heavy blocked bogus",
    suggestions,
    projects,
    tags,
    false,
  );
  expect(applied.draft.priority).toBe("P1");
  expect(applied.draft.energy).toBe("5");
  expect(applied.draft.readiness).toBe("blocked");
  expect(applied.unmatched).toEqual(["bogus"]);
});

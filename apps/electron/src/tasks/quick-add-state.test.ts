import { ClientFailure, HttpRefusal } from "@todo/client-core";
import type { QuickAddDraft } from "@todo/contract";
import { expect, it, vi } from "vitest";
import {
  applyQuickAddIgnored,
  caretWord,
  hasQuickAddTokens,
  MAX_QUICK_ADD_DEPENDENCIES,
  quickAddChips,
  quickAddErrorMessage,
  quickAddInput,
  quickAddSubmitPlan,
  quickAddTimeZone,
  removeQuickAddChip,
  suggestionsFor,
  toggleQuickAddDependency,
} from "./quick-add-state.ts";

const draft = (overrides: Partial<QuickAddDraft> = {}): QuickAddDraft => ({
  title: "Ship release" as QuickAddDraft["title"],
  priority: "P1" as QuickAddDraft["priority"],
  project: "Launch" as NonNullable<QuickAddDraft["project"]>,
  tags: ["ops", "web"] as unknown as QuickAddDraft["tags"],
  due_at: { kind: "date", date: "2026-12-01" } as QuickAddDraft["due_at"],
  scheduled_at: {
    kind: "instant",
    utc: "2026-11-30T15:00:00Z",
    time_zone: "UTC",
  } as QuickAddDraft["scheduled_at"],
  ...overrides,
});

it("resolves a non-empty time zone with UTC fallback", () => {
  expect(quickAddTimeZone().length).toBeGreaterThan(0);
  const original = Intl.DateTimeFormat;
  const spy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation((() => ({
    resolvedOptions: () => ({ timeZone: "" }),
  })) as unknown as typeof Intl.DateTimeFormat);
  try {
    expect(quickAddTimeZone()).toBe("UTC");
  } finally {
    spy.mockRestore();
    void original;
  }
});

it("builds trimmed QuickAddInput only for non-empty text", () => {
  expect(quickAddInput("   ")).toBeUndefined();
  expect(
    quickAddInput("  Pay rent #finance  ", "2026-11-24T10:00:00Z", " "),
  ).toEqual({
    text: "Pay rent #finance",
    now: "2026-11-24T10:00:00Z",
    time_zone: quickAddTimeZone(),
  });
  expect(
    quickAddInput("Pay rent", "2026-11-24T10:00:00Z", "America/Bogota"),
  ).toEqual({
    text: "Pay rent",
    now: "2026-11-24T10:00:00Z",
    time_zone: "America/Bogota",
  });
});

it("detects quick-add syntax tokens without flagging plain titles", () => {
  expect(hasQuickAddTokens("Call Alice")).toBe(false);
  expect(hasQuickAddTokens("Review stop1 metrics")).toBe(false);
  expect(hasQuickAddTokens('Quote "tomorrow"')).toBe(false);
  expect(hasQuickAddTokens("Buy milk tomorrow")).toBe(true);
  expect(hasQuickAddTokens("Call friday 3pm")).toBe(true);
  expect(hasQuickAddTokens("Buy milk p1")).toBe(true);
  expect(hasQuickAddTokens("p4 triage")).toBe(true);
  expect(hasQuickAddTokens("Deploy #ops")).toBe(true);
  expect(hasQuickAddTokens("Spec @Launch")).toBe(true);
  expect(hasQuickAddTokens("Submit due:tomorrow")).toBe(true);
  expect(hasQuickAddTokens("Plan scheduled:2026-12-01")).toBe(true);
});

it("extracts caret words, quotes multi-word tag/project suggestions, caps dependencies at 13, and applies ignored keys", () => {
  expect(caretWord('Meet @"Home Off', 15)).toEqual({
    word: '@"Home Off',
    start: 5,
  });
  expect(suggestionsFor('@"home', ["ops"], ["Home Office", "Work"])).toEqual([
    '@"Home Office"',
  ]);
  expect(suggestionsFor("#op", ["ops log", "other"], [])).toEqual([
    '#"ops log"',
  ]);
  expect(suggestionsFor("p", [], [])).toEqual(["p1", "p2", "p3", "p4"]);
  expect(suggestionsFor("tom", [], [])).toEqual(["tomorrow"]);

  let deps: readonly string[] = [];
  for (let index = 0; index < MAX_QUICK_ADD_DEPENDENCIES + 2; index++) {
    deps = toggleQuickAddDependency(deps as never, `t-${index}` as never);
  }
  expect(deps).toHaveLength(MAX_QUICK_ADD_DEPENDENCIES);
  expect(toggleQuickAddDependency(deps as never, "t-0" as never)).toHaveLength(
    MAX_QUICK_ADD_DEPENDENCIES - 1,
  );

  const reduced = applyQuickAddIgnored(draft(), ["priority", "due"]);
  expect(reduced.priority).toBe("P3");
  expect(reduced.due_at).toBeNull();
});

it("extracts display chips and supports removing each chip independently", () => {
  const full = draft();
  const chips = quickAddChips(full, {
    zone: "UTC",
    now: new Date("2026-11-24T00:00:00Z"),
  });
  expect(chips).toEqual([
    { id: "priority", kind: "priority", label: "Priority", value: "P1" },
    { id: "project", kind: "project", label: "Project", value: "Launch" },
    { id: "tag:ops", kind: "tag", label: "Tag", value: "#ops" },
    { id: "tag:web", kind: "tag", label: "Tag", value: "#web" },
    { id: "due", kind: "due", label: "Due", value: "December 1" },
    {
      id: "scheduled",
      kind: "scheduled",
      label: "Scheduled",
      value: "November 30 at 3:00 PM",
    },
  ]);

  const noTag = removeQuickAddChip(full, "tag:ops");
  expect(noTag.tags).toEqual(["web"]);
  const defaultPriority = removeQuickAddChip(noTag, "priority");
  expect(defaultPriority.priority).toBe("P3");
  const cleared = removeQuickAddChip(
    removeQuickAddChip(removeQuickAddChip(defaultPriority, "project"), "due"),
    "scheduled",
  );
  expect(cleared.project).toBeNull();
  expect(cleared.due_at).toBeNull();
  expect(cleared.scheduled_at).toBeNull();
  expect(quickAddChips(cleared)).toEqual([
    { id: "tag:web", kind: "tag", label: "Tag", value: "#web" },
  ]);
  expect(removeQuickAddChip(full, "unknown")).toBe(full);
});

it("maps HTTP refusals and client failures to quiet or actionable messages", () => {
  expect(
    quickAddErrorMessage(
      new HttpRefusal(422, { message: "Add a title before adding tokens." }),
    ),
  ).toBe("Add a title before adding tokens.");
  expect(quickAddErrorMessage(new HttpRefusal(400, null))).toBe(
    "Check the quick-add syntax and try again.",
  );
  expect(quickAddErrorMessage(new HttpRefusal(401, null))).toBe(
    "Your session is not authorized to parse quick-add tokens.",
  );
  expect(quickAddErrorMessage(new HttpRefusal(403, null))).toBe(
    "Your session is not authorized to parse quick-add tokens.",
  );
  expect(quickAddErrorMessage(new HttpRefusal(500, {}))).toBe(
    "Could not parse quick-add tokens (HTTP 500).",
  );
  expect(
    quickAddErrorMessage(
      new ClientFailure({ code: "cancelled", exitCode: 1 }, "cancelled"),
    ),
  ).toBe("");
  expect(
    quickAddErrorMessage(
      new ClientFailure({ code: "stale_scope", exitCode: 1 }, "stale"),
    ),
  ).toBe("");
  expect(
    quickAddErrorMessage(
      new ClientFailure(
        { code: "server_required", exitCode: 1 },
        "Could not reach server.",
      ),
    ),
  ).toBe("Could not reach server.");
  expect(quickAddErrorMessage(new Error("Boom"))).toBe("Boom");
  expect(quickAddErrorMessage("unexpected")).toBe(
    "Could not parse quick-add tokens.",
  );
});

it("submits parsed drafts only when the current input still matches", () => {
  const parsed = draft();
  expect(
    quickAddSubmitPlan({
      rawText: "   ",
      draft: parsed,
      draftSource: "Ship release p1",
    }),
  ).toBeUndefined();
  expect(
    quickAddSubmitPlan({
      rawText: " Ship release p1 ",
      draft: parsed,
      draftSource: "Ship release p1",
    }),
  ).toEqual({ kind: "parsed", draft: parsed });
  expect(
    quickAddSubmitPlan({
      rawText: "Ship release p2",
      draft: parsed,
      draftSource: "Ship release p1",
    }),
  ).toEqual({ kind: "plain", title: "Ship release p2" });
  expect(
    quickAddSubmitPlan({
      rawText: "Plain task",
      draft: undefined,
      draftSource: undefined,
    }),
  ).toEqual({ kind: "plain", title: "Plain task" });
});

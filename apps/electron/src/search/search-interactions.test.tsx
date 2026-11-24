import { expect, it } from "@effect/vitest";
import { profileSnapshotFromBootstrap } from "@todo/client-core";
import type { Bootstrap, Task } from "@todo/contract";
import { interactionBudgets } from "@todo/profiler";
import type { Token } from "@ui-sdk/react/token-input";
import { renderToStaticMarkup } from "react-dom/server";
import type { ShellProfiler } from "../shell/interaction.ts";
import { fixtureTask } from "../tasks/task-fixture.ts";
import {
  filterCategoryForGroup,
  filterInteraction,
  recordSearchFocus,
  searchInputInteraction,
  shouldRecordSearchEcho,
  toggleFilterChoice,
} from "./search-interactions.ts";
import { TaskFilters } from "./task-filters.tsx";
import { TaskSearch } from "./task-search.tsx";
import type { CatalogSearchResult } from "./use-search-results.ts";

const budget = (inventory_id: string, subtype: string) =>
  interactionBudgets.find(
    (row) => row.inventory_id === inventory_id && row.subtype === subtype,
  );

it("registers I05 and I06 Wave 1 filter/search subtypes with profiler budgets", () => {
  expect(filterInteraction).toEqual({
    open: { inventory_id: "I05", subtype: "openFilters" },
    edit: { inventory_id: "I05", subtype: "filters" },
    project: { inventory_id: "I05", subtype: "projectFilter" },
    tag: { inventory_id: "I05", subtype: "tagFilter" },
    cancel: { inventory_id: "I05", subtype: "cancelFilters" },
  });
  expect(searchInputInteraction).toEqual({
    focus: { inventory_id: "I06", subtype: "focusSearch" },
    echo: { inventory_id: "I06", subtype: "searchEcho" },
  });
  for (const category of [
    ...Object.values(filterInteraction),
    ...Object.values(searchInputInteraction),
  ]) {
    expect(budget(category.inventory_id, category.subtype)).toMatchObject({
      inventory_id: category.inventory_id,
      subtype: category.subtype,
      endpoint: "rendered_result",
    });
  }
});

it("maps filter groups to the distinct Project, Tag, and general filter categories", () => {
  expect(filterCategoryForGroup("Project")).toEqual(filterInteraction.project);
  expect(filterCategoryForGroup("Tag")).toEqual(filterInteraction.tag);
  expect(filterCategoryForGroup("Status")).toEqual(filterInteraction.edit);
  expect(filterCategoryForGroup("Priority")).toEqual(filterInteraction.edit);
  expect(filterCategoryForGroup("Dependencies")).toEqual(
    filterInteraction.edit,
  );
  expect(filterCategoryForGroup("Due")).toEqual(filterInteraction.edit);
});

it("toggles single-select filter groups mutually exclusively while keeping Tag multi-select", () => {
  const priorityChoices = [
    ["p1", "P1"],
    ["p2", "P2"],
  ] as const;
  const tagChoices = [
    ["#ops", "#ops"],
    ["#docs", "#docs"],
  ] as const;

  const p1Only = toggleFilterChoice([], "p1", "P1", priorityChoices, false);
  expect(p1Only.map((t) => t.value)).toEqual(["p1"]);

  const p2Replaced = toggleFilterChoice(
    p1Only,
    "p2",
    "P2",
    priorityChoices,
    false,
  );
  expect(p2Replaced.map((t) => t.value)).toEqual(["p2"]);

  const clearedPriority = toggleFilterChoice(
    p2Replaced,
    "p2",
    "P2",
    priorityChoices,
    false,
  );
  expect(clearedPriority).toEqual([]);

  const oneTag = toggleFilterChoice([], "#ops", "#ops", tagChoices, true);
  const twoTags = toggleFilterChoice(
    oneTag,
    "#docs",
    "#docs",
    tagChoices,
    true,
  );
  expect(twoTags.map((t: Token) => t.value)).toEqual(["#ops", "#docs"]);

  const droppedOneTag = toggleFilterChoice(
    twoTags,
    "#ops",
    "#ops",
    tagChoices,
    true,
  );
  expect(droppedOneTag.map((t) => t.value)).toEqual(["#docs"]);
});

it("identifies search echo triggers and records focusSearch with layout measurement", () => {
  expect(
    shouldRecordSearchEcho({ inventory_id: "I06", subtype: "search" }),
  ).toBe(true);
  expect(
    shouldRecordSearchEcho({ inventory_id: "I06", subtype: "pasteSearch" }),
  ).toBe(true);
  expect(
    shouldRecordSearchEcho({ inventory_id: "I06", subtype: "clearSearch" }),
  ).toBe(false);
  expect(
    shouldRecordSearchEcho({ inventory_id: "I05", subtype: "applyFilters" }),
  ).toBe(false);

  const started: Array<{
    category: unknown;
    context: unknown;
    committed: unknown[];
    ended: string[];
  }> = [];
  const profiler = {
    startInteraction(category: unknown, context: Record<string, unknown> = {}) {
      const committed: unknown[] = [];
      const ended: string[] = [];
      const record = {
        category,
        context,
        committed,
        ended,
      };
      started.push(record);
      return {
        resultCommitted(data: unknown) {
          committed.push(data);
        },
        end(outcome: string) {
          ended.push(outcome);
        },
      };
    },
  } as unknown as ShellProfiler;

  let measured = 0;
  const keyProto =
    typeof globalThis.KeyboardEvent === "function"
      ? globalThis.KeyboardEvent.prototype
      : Event.prototype;
  const keyEvent = Object.setPrototypeOf(
    { isTrusted: true, type: "keydown", key: "k" },
    keyProto,
  ) as unknown as Event;
  const prevKeyboardEvent = globalThis.KeyboardEvent;
  if (typeof globalThis.KeyboardEvent !== "function") {
    globalThis.KeyboardEvent = Event as unknown as typeof KeyboardEvent;
  }
  try {
    recordSearchFocus(profiler, true, keyEvent, {
      getBoundingClientRect() {
        measured += 1;
        return {} as DOMRect;
      },
    } as HTMLElement);
  } finally {
    globalThis.KeyboardEvent = prevKeyboardEvent;
  }
  expect(measured).toBe(1);
  expect(started).toHaveLength(1);
  expect(started[0]?.category).toEqual(searchInputInteraction.focus);
  expect(started[0]?.context).toEqual({
    mode: "compact",
    input_kind: "keyboard",
  });
  expect(started[0]?.committed).toEqual([
    { render_stage: "layout_complete", correct: true, outcome: "completed" },
  ]);
  expect(started[0]?.ended).toEqual(["completed"]);
});

it("renders TaskFilters and TaskSearch cleanly in SSR with projects and tags", () => {
  const at = "2026-11-13T15:00:00Z";
  const profileId = "work" as Task["profile_id"];
  const task = fixtureTask({
    id: "00000000-0000-0000-0000-000000000001" as Task["id"],
    profile_id: profileId,
  });
  const bootstrap = {
    kind: "bootstrap",
    profile_id: profileId,
    cursor: "initial/1",
    through: { generation: "initial", seq: 1 },
    view_clock: { now: at, day: "2026-11-13", time_zone: "UTC" },
    tasks: [task],
    dependencies: [],
    graph: [
      {
        task_id: task.id,
        ready: true,
        blocked: false,
        open_blocker_count: 0,
        remaining_energy: { energy: 0, unweighted: 0 },
      },
    ],
    catalog: {
      profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
      projects: [
        {
          id: "00000000-0000-0000-0000-000000000101",
          profile_id: profileId,
          name: "Alpha",
          slug: "alpha",
          archived: false,
          created_at: at,
          updated_at: at,
        },
      ],
      tags: [
        {
          id: "00000000-0000-0000-0000-000000000201",
          profile_id: profileId,
          name: "urgent",
          slug: "urgent",
          created_at: at,
          updated_at: at,
        },
      ],
      counts: { all: 1, today: 0, overdue: 0, scheduled: 0, inbox: 1 },
      views: {
        all: [{ name: "P3", task_ids: [task.id] }],
        today: [],
        overdue: [],
        scheduled: [],
        inbox: [],
      },
      dependency_order: [task.id],
      lightest_first: [task.id],
    },
  } as unknown as Bootstrap;
  const snapshot = profileSnapshotFromBootstrap(bootstrap);

  const filterHtml = renderToStaticMarkup(
    <TaskFilters
      chips={[]}
      projects={snapshot.catalog.projects}
      tags={snapshot.catalog.tags}
      compact={false}
      apply={() => {}}
    />,
  );
  expect(filterHtml).toContain("Filters");

  const searchHtml = renderToStaticMarkup(
    <TaskSearch
      snapshot={snapshot}
      queryTasks={() => Promise.resolve({} as never)}
      view="all"
      compact={false}
      order={{ value: "planning", select: () => {} }}
      renderResults={(_result: CatalogSearchResult) => <div>Results</div>}
    />,
  );
  expect(searchHtml).toContain('aria-label="Search tasks"');
  expect(searchHtml).toContain("Filters");
});

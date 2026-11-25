import { expect, it } from "@effect/vitest";
import type { Token } from "@ui-sdk/react/token-input";
import { renderToStaticMarkup } from "react-dom/server";
import { CompactNavigation } from "../shell/navigation.tsx";
import { createVisibleCountStore } from "../shell/visible-count.ts";
import type { Task } from "../tasks/commands.ts";
import { listSignals } from "../tasks/list-signals.ts";
import { fixtureTask } from "../tasks/task-fixture.ts";
import { TaskRow } from "../tasks/task-row.tsx";
import { idleWriteState } from "../tasks/task-write.ts";
import { sameTaskFilterProps, TaskFilters } from "./task-filters.tsx";
import { displayedSearchResult } from "./task-search.tsx";
import type {
  CatalogQuery,
  CatalogSearchResult,
} from "./use-search-results.ts";

type TaskId = Task["id"];

it("marks TaskRow with data-write-feedback only when write feedback or pending state is active", () => {
  const task = fixtureTask({ id: "t-vis" as TaskId, priority: "P1" });
  const snapshot = {
    view_clock: {
      now: "2026-11-21T12:00:00Z",
      day: "2026-11-21",
      time_zone: "UTC",
    },
    tasks: new Map([[task.id, task]]),
    dependencies: new Map(),
    graph: new Map(),
    catalog: {
      projects: [],
      tags: [],
      views: {
        overdue: [{ name: "Overdue", task_ids: [] }],
        today: [
          { name: "Overdue", task_ids: [] },
          { name: "Due today", task_ids: [] },
        ],
      },
    },
  } as never;
  const rowSignals = listSignals(snapshot)(task);
  const commonProps = {
    task,
    signals: rowSignals,
    selected: false,
    pending: false,
    canWrite: true,
    menuOpen: false,
    copyMessage: undefined,
    copyStatus: undefined,
    open: () => undefined,
    submitWrite: () => true,
    copyId: () => undefined,
    onMenuClick: () => undefined,
    onMenuKeyDown: () => undefined,
    canDrag: false,
    dragging: false,
    dropTarget: false,
    onDragStart: undefined,
    onDragOver: undefined,
    onDragLeave: undefined,
    onDrop: undefined,
    onDragEnd: undefined,
  };
  const idleHtml = renderToStaticMarkup(
    <TaskRow {...commonProps} writeState={idleWriteState} />,
  );
  expect(idleHtml).not.toContain("data-write-feedback");
  const busyHtml = renderToStaticMarkup(
    <TaskRow {...commonProps} writeState={{ kind: "pending" }} />,
  );
  expect(busyHtml).toContain('data-write-feedback=""');
});

it("memoizes TaskFilters and omits closed popover form/fieldsets from initial render", () => {
  const memoFilter = TaskFilters as unknown as {
    readonly $$typeof?: symbol;
    readonly compare?: typeof sameTaskFilterProps;
  };
  expect(memoFilter.$$typeof).toBe(Symbol.for("react.memo"));
  expect(memoFilter.compare).toBe(sameTaskFilterProps);

  const chipA: Token = { id: "c1", type: "filter", value: "p1", label: "P1" };
  const chipB: Token = { id: "c1", type: "filter", value: "p1", label: "P1" };
  const projects = [] as never;
  const tags = [] as never;
  const apply = () => undefined;
  expect(
    sameTaskFilterProps(
      { chips: [chipA], projects, tags, compact: false, apply },
      { chips: [chipB], projects, tags, compact: false, apply },
    ),
  ).toBe(true);
  expect(
    sameTaskFilterProps(
      { chips: [chipA], projects, tags, compact: false, apply },
      {
        chips: [{ ...chipB, value: "p2" }],
        projects,
        tags,
        compact: false,
        apply,
      },
    ),
  ).toBe(false);
  expect(
    sameTaskFilterProps(
      { chips: [chipA], projects, tags, compact: false, apply },
      {
        chips: [chipB],
        projects,
        tags,
        compact: false,
        apply: () => undefined,
      },
    ),
  ).toBe(false);

  const html = renderToStaticMarkup(
    <TaskFilters
      chips={[chipA]}
      projects={projects}
      tags={tags}
      compact={false}
      apply={apply}
    />,
  );
  expect(html).toContain("Filters");
  expect(html).toContain('class="task-filter-count"');
  expect(html).not.toContain("<form");
  expect(html).not.toContain("<fieldset");
});

it("caches displayCatalogGroups per groups reference and matches exact UTF-8 byte order for ASCII and non-ASCII ids", () => {
  const utf8 = new TextEncoder();
  const utf8Compare = (left: string, right: string) => {
    const a = utf8.encode(left);
    const b = utf8.encode(right);
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const diff = (a[i] ?? 0) - (b[i] ?? 0);
      if (diff !== 0) return diff;
    }
    return a.length - b.length;
  };
  const ids = [
    "\u{10000}" as TaskId,
    "\uE000" as TaskId,
    "bench-0010" as TaskId,
    "bench-0002" as TaskId,
    "a-unicode-\u{10000}" as TaskId,
    "a-unicode-\uE000" as TaskId,
  ];
  const groups: CatalogSearchResult["groups"] = [{ name: "P1", task_ids: ids }];
  const rows: CatalogSearchResult = {
    kind: "catalog",
    cursor: "initial/1" as CatalogSearchResult["cursor"],
    typedWords: [],
    groups,
    tasks: [],
    counts: { all: ids.length, today: 0, overdue: 0, scheduled: 0, inbox: 0 },
  };
  const allPlanning: CatalogQuery = {
    view: { kind: "catalog", name: "all" },
    order: "planning",
    filter: { kind: "And", predicates: [] },
  };
  const filteredP1: CatalogQuery = {
    view: { kind: "catalog", name: "all" },
    order: "planning",
    filter: {
      kind: "And",
      predicates: [{ kind: "Priority", priority: "P1" }],
    },
  };

  const first = displayedSearchResult(rows, allPlanning);
  const second = displayedSearchResult(rows, allPlanning);
  expect(first?.groups).toBe(second?.groups);
  const expectedOrder = [...ids].sort(utf8Compare);
  expect(first?.groups[0]?.task_ids).toEqual(expectedOrder);
  // UTF-8 byte order places BMP private-use \uE000 (0xEE ...) before Astral \u{10000} (0xF0 ...), unlike UTF-16 code units.
  expect(first?.groups[0]?.task_ids.indexOf("\uE000" as TaskId)).toBeLessThan(
    first?.groups[0]?.task_ids.indexOf("\u{10000}" as TaskId) ?? -1,
  );

  const filtered = displayedSearchResult(rows, filteredP1);
  expect(filtered?.groups).toBe(groups);
});

it("notifies only subscribed listeners in createVisibleCountStore and renders count in CompactNavigation", () => {
  const store = createVisibleCountStore();
  let notifications = 0;
  const unsubscribe = store.subscribe(() => {
    notifications += 1;
  });
  store.set(480);
  store.set(480);
  store.set(120);
  expect(notifications).toBe(2);
  expect(store.get()).toBe(120);
  unsubscribe();
  store.set(10);
  expect(notifications).toBe(2);

  const html = renderToStaticMarkup(
    <CompactNavigation
      view="all"
      profile={{
        id: "work",
        name: "Work",
        profiles: [],
        actions: [],
      }}
      visibleCountStore={store}
      selectProject={() => undefined}
      select={() => undefined}
      expand={() => undefined}
      triggerRef={{ current: null }}
      heading={{ current: null }}
    />,
  );
  expect(html).toContain("10 tasks");
});

import { expect, it } from "@effect/vitest";
import { profileSnapshotFromBootstrap } from "@todo/client-core";
import type { Bootstrap, Task } from "@todo/contract";
import type { TokenInputValue } from "@ui-sdk/react/token-input";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import { fixtureTask } from "../tasks/task-fixture.ts";

let hookSlots: unknown[] = [];
let hookCursor = 0;
let refSlots: Array<{ current: unknown }> = [];
let refCursor = 0;
let pendingLayouts: Array<() => void> = [];

function beginMockRender() {
  hookCursor = 0;
  refCursor = 0;
  pendingLayouts = [];
}

function flushMockLayouts() {
  for (const fn of pendingLayouts.splice(0)) fn();
}

const capturedFilters: Array<Record<string, unknown>> = [];
const capturedTokenInputs: Array<{
  onValueChange?: (
    next: TokenInputValue,
    details: Record<string, unknown>,
  ) => void;
}> = [];

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      const idx = hookCursor++;
      if (!(idx in hookSlots)) {
        hookSlots[idx] =
          typeof initial === "function"
            ? (initial as () => unknown)()
            : initial;
      }
      return [
        hookSlots[idx],
        (next: unknown) => {
          hookSlots[idx] =
            typeof next === "function"
              ? (next as (prev: unknown) => unknown)(hookSlots[idx])
              : next;
        },
      ];
    },
    useRef: (initial: unknown) => {
      const idx = refCursor++;
      refSlots[idx] ??= { current: initial };
      return refSlots[idx];
    },
    useMemo: (factory: () => unknown) => factory(),
    useCallback: (fn: unknown) => fn,
    useLayoutEffect: (effect: () => undefined | (() => void)) => {
      pendingLayouts.push(() => {
        effect();
      });
    },
    useEffect: () => undefined,
  };
});

vi.mock("./task-filters.tsx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./task-filters.tsx")>();
  return {
    ...actual,
    TaskFilters: (props: Record<string, unknown>) => {
      capturedFilters.push(props);
      return <div data-testid="mock-filters" />;
    },
  };
});

vi.mock("@ui-sdk/react/button", () => ({
  Button: ({ children }: { children?: ReactNode }) => (
    <button type="button">{children}</button>
  ),
}));

vi.mock("@ui-sdk/react/select", () => ({
  Select: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SelectContent: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
  SelectItem: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SelectLabel: ({ children }: { children?: ReactNode }) => (
    <span>{children}</span>
  ),
  SelectTrigger: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
  SelectValue: () => <span />,
}));

vi.mock("@ui-sdk/react/shortcuts", () => ({
  useShortcut: () => undefined,
}));

vi.mock("@ui-sdk/react/token-input", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@ui-sdk/react/token-input")>();
  return {
    ...actual,
    TokenInput: (props: {
      children?: ReactNode;
      onValueChange?: (
        next: TokenInputValue,
        details: Record<string, unknown>,
      ) => void;
    }) => {
      capturedTokenInputs.push(props);
      return <div>{props.children}</div>;
    },
    TokenInputEditor: () => <div />,
    TokenInputToken: ({ children }: { children?: ReactNode }) => (
      <span>{children}</span>
    ),
  };
});

vi.mock("@ui-sdk/react/trigger-menu", () => ({
  TriggerMenu: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
  TriggerMenuContent: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
  TriggerMenuList: () => <div />,
  TriggerMenuStatus: () => <span />,
}));

vi.mock("./use-search-results.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./use-search-results.ts")>();
  return {
    ...actual,
    useSearchResults: ({
      snapshot,
    }: {
      snapshot: ReturnType<typeof profileSnapshotFromBootstrap>;
    }) => ({
      layout: { current: null },
      rows: {
        kind: "catalog",
        cursor: snapshot.cursor,
        typedWords: [],
        groups: snapshot.catalog.views.all,
        tasks: [],
        counts: snapshot.catalog.counts,
      },
      rowsSnapshot: snapshot,
      rowsQuery: {
        view: { kind: "catalog", name: "all" },
        order: "planning",
        filter: { kind: "And", predicates: [] },
      },
      pending: false,
      message: undefined,
    }),
  };
});

const { TaskSearch } = await import("./task-search.tsx");

it("keeps TaskFilters apply callback identity stable across value changes in TaskSearch", () => {
  hookSlots = [];
  refSlots = [];
  capturedFilters.length = 0;
  capturedTokenInputs.length = 0;

  const at = "2026-11-21T15:00:00Z";
  const profileId = "work" as Task["profile_id"];
  const task = fixtureTask({ profile_id: profileId, priority: "P1" });
  const snapshot = profileSnapshotFromBootstrap({
    kind: "bootstrap",
    profile_id: profileId,
    cursor: "initial/1",
    through: { generation: "initial", seq: 1 },
    view_clock: { now: at, day: "2026-11-21", time_zone: "UTC" },
    tasks: [task],
    dependencies: [],
    graph: [],
    catalog: {
      profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
      projects: [],
      tags: [],
      counts: { all: 1, today: 0, overdue: 0, scheduled: 0, inbox: 1 },
      views: {
        all: [
          { name: "P1", task_ids: [task.id] },
          { name: "P2", task_ids: [] },
          { name: "P3", task_ids: [] },
          { name: "P4", task_ids: [] },
        ],
        today: [],
        overdue: [],
        scheduled: [],
        inbox: [],
      },
      dependency_order: [task.id],
      lightest_first: [task.id],
    },
  } as unknown as Bootstrap);

  const renderOnce = () => {
    beginMockRender();
    renderToStaticMarkup(
      <TaskSearch
        snapshot={snapshot}
        queryTasks={() => undefined}
        view="all"
        compact={false}
        order={{ value: "planning", select: () => undefined }}
        renderResults={() => <div />}
      />,
    );
    flushMockLayouts();
  };

  renderOnce();
  expect(capturedFilters).toHaveLength(1);
  expect(capturedTokenInputs).toHaveLength(1);
  capturedTokenInputs[0]?.onValueChange?.(["p1"], {
    reason: "input-change",
    removed: [],
  });
  renderOnce();

  expect(capturedFilters).toHaveLength(2);
  expect(capturedFilters[1]?.apply).toBe(capturedFilters[0]?.apply);
});

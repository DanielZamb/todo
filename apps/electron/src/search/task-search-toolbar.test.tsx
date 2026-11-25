import { expect, it } from "@effect/vitest";
import { profileSnapshotFromBootstrap } from "@todo/client-core";
import type { Bootstrap, Task } from "@todo/contract";
import type { Token, TokenInputValue } from "@ui-sdk/react/token-input";
import { Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import { fixtureTask } from "../tasks/task-fixture.ts";

let hookSlots: unknown[] = [];
let hookCursor = 0;
let refSlots: Array<{ current: unknown }> = [];
let refCursor = 0;
let editorRef: { current: unknown } | undefined;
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
  value?: TokenInputValue;
  renderToken?: (token: Token) => ReactNode;
  onValueChange?: (
    next: TokenInputValue,
    details: Record<string, unknown>,
  ) => void;
}> = [];
const capturedEditors: Array<{
  onKeyDownCapture?: (event: {
    key: string;
    nativeEvent: { isComposing: boolean };
    preventDefault: () => void;
    stopPropagation: () => void;
  }) => void;
}> = [];
const capturedButtons: Array<{
  "aria-label"?: string;
  onClick?: () => void;
}> = [];
const capturedControllers: Array<{
  setValue: ReturnType<typeof vi.fn>;
  focus: ReturnType<typeof vi.fn>;
  getValue: ReturnType<typeof vi.fn>;
  removeToken: ReturnType<typeof vi.fn>;
}> = [];

function resetHarness() {
  hookSlots = [];
  refSlots = [];
  editorRef = undefined;
  capturedFilters.length = 0;
  capturedTokenInputs.length = 0;
  capturedEditors.length = 0;
  capturedButtons.length = 0;
  capturedControllers.length = 0;
}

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
      if (initial === null && editorRef === undefined)
        editorRef = refSlots[idx];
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
  Button: (props: {
    children?: ReactNode;
    "aria-label"?: string;
    onClick?: () => void;
  }) => {
    capturedButtons.push(props);
    return <button type="button">{props.children}</button>;
  },
}));

vi.mock("@ui-sdk/react/input", () => ({
  Input: () => <input />,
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
    createTokenInputController: () => {
      const controller = {
        setValue: vi.fn(),
        focus: vi.fn(),
        getValue: vi.fn(() => []),
        removeToken: vi.fn(),
      };
      capturedControllers.push(controller);
      return controller;
    },
    TokenInput: (props: {
      children?: ReactNode;
      value?: TokenInputValue;
      renderToken?: (token: Token) => ReactNode;
      onValueChange?: (
        next: TokenInputValue,
        details: Record<string, unknown>,
      ) => void;
    }) => {
      capturedTokenInputs.push(props);
      return (
        <div>
          {Array.isArray(props.value)
            ? props.value.map((part, index) =>
                typeof part === "string" ? null : (
                  <Fragment key={part.id ?? String(index)}>
                    {props.renderToken?.(part)}
                  </Fragment>
                ),
              )
            : null}
          {props.children}
        </div>
      );
    },
    TokenInputEditor: (props: {
      onKeyDownCapture?: (event: {
        key: string;
        nativeEvent: { isComposing: boolean };
        preventDefault: () => void;
        stopPropagation: () => void;
      }) => void;
    }) => {
      capturedEditors.push(props);
      return <div />;
    },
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

function createTestSnapshot() {
  const at = "2026-11-21T15:00:00Z";
  const profileId = "work" as Task["profile_id"];
  const task = fixtureTask({ profile_id: profileId, priority: "P1" });
  return profileSnapshotFromBootstrap({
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
}

function createRenderSearch() {
  const snapshot = createTestSnapshot();
  return () => {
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
}

function pressKey(key: string, options: { isComposing?: boolean } = {}) {
  const preventDefault = vi.fn();
  const stopPropagation = vi.fn();
  const nativeEvent = { isComposing: options.isComposing ?? false };
  capturedEditors.at(-1)?.onKeyDownCapture?.({
    key,
    nativeEvent,
    preventDefault,
    stopPropagation,
  });
  return { nativeEvent, preventDefault, stopPropagation };
}

it("keeps TaskFilters apply callback identity stable across value changes in TaskSearch", () => {
  resetHarness();
  const renderOnce = createRenderSearch();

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

it("clears non-empty search text on Escape while keeping filter chips", () => {
  resetHarness();
  const renderOnce = createRenderSearch();
  const chip: Token = { id: "c1", type: "filter", value: "p1", label: "p1" };

  renderOnce();
  const controller = capturedControllers[0];
  expect(controller).toBeDefined();
  capturedTokenInputs.at(-1)?.onValueChange?.([chip, "Inspect the scratch"], {
    reason: "input-change",
    removed: [],
  });
  renderOnce();

  const { nativeEvent, preventDefault, stopPropagation } = pressKey("Escape");
  expect(controller?.setValue).toHaveBeenCalledTimes(1);
  expect(controller?.setValue).toHaveBeenCalledWith([chip], {
    event: nativeEvent,
  });
  expect(controller?.focus).toHaveBeenCalledTimes(1);
  expect(preventDefault).toHaveBeenCalledTimes(1);
  expect(stopPropagation).toHaveBeenCalledTimes(1);
});

it("treats Escape as a no-op when search text is empty", () => {
  resetHarness();
  const renderOnce = createRenderSearch();
  const chip: Token = { id: "c1", type: "filter", value: "p1", label: "p1" };

  renderOnce();
  const controller = capturedControllers[0];
  const emptyPress = pressKey("Escape");
  expect(controller?.setValue).not.toHaveBeenCalled();
  expect(controller?.focus).not.toHaveBeenCalled();
  expect(emptyPress.preventDefault).not.toHaveBeenCalled();
  expect(emptyPress.stopPropagation).not.toHaveBeenCalled();

  capturedTokenInputs.at(-1)?.onValueChange?.([chip], {
    reason: "item-press",
    removed: [],
  });
  renderOnce();
  const chipOnlyPress = pressKey("Escape");
  expect(controller?.setValue).not.toHaveBeenCalled();
  expect(chipOnlyPress.preventDefault).not.toHaveBeenCalled();
  expect(chipOnlyPress.stopPropagation).not.toHaveBeenCalled();
});

it("keeps search text intact on Escape when suggestions are active, chip editor is open, or IME is composing", () => {
  resetHarness();
  const renderOnce = createRenderSearch();
  const chip: Token = { id: "c1", type: "filter", value: "p1", label: "p1" };

  renderOnce();
  const controller = capturedControllers[0];
  capturedTokenInputs.at(-1)?.onValueChange?.([chip, "fixture"], {
    reason: "input-change",
    removed: [],
  });
  renderOnce();

  // Suggestion menu open (aria-activedescendant set)
  if (editorRef) {
    editorRef.current = {
      getAttribute: (name: string) =>
        name === "aria-activedescendant" ? "suggestion-1" : null,
      getBoundingClientRect: () => ({}),
    };
  }
  const activeSuggestion = pressKey("Escape");
  expect(controller?.setValue).not.toHaveBeenCalled();
  expect(activeSuggestion.preventDefault).not.toHaveBeenCalled();

  // IME composing
  if (editorRef) {
    editorRef.current = {
      getAttribute: () => null,
      getBoundingClientRect: () => ({}),
    };
  }
  const composing = pressKey("Escape", { isComposing: true });
  expect(controller?.setValue).not.toHaveBeenCalled();
  expect(composing.preventDefault).not.toHaveBeenCalled();

  // Chip editor active
  const editButton = capturedButtons.find(
    (button) => button["aria-label"] === "Edit filter p1",
  );
  expect(editButton?.onClick).toBeDefined();
  editButton?.onClick?.();
  renderOnce();
  const editingChip = pressKey("Escape");
  expect(controller?.setValue).not.toHaveBeenCalled();
  expect(editingChip.preventDefault).not.toHaveBeenCalled();
});

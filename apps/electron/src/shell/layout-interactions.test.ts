import { expect, it } from "@effect/vitest";
import { profileSnapshotFromBootstrap } from "@todo/client-core";
import type { Bootstrap, Task } from "@todo/contract";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CatalogSearchResult } from "../search/use-search-results.ts";
import { fixtureTask } from "../tasks/task-fixture.ts";
import { TaskList } from "../tasks/task-list.tsx";
import type { ShellProfiler } from "./interaction.ts";
import {
  clampDetailWidth,
  createDividerController,
  createFrameSettleObserver,
  DETAIL_WIDTH_DEFAULT,
  DETAIL_WIDTH_MAX,
  DETAIL_WIDTH_MIN,
  layoutInteraction,
  toggleCollapsedGroup,
} from "./layout-interactions.ts";
import { Shell } from "./shell.tsx";

type RecordedInteraction = {
  readonly category: {
    readonly inventory_id: string;
    readonly subtype: string;
  };
  readonly context: Record<string, unknown>;
  readonly committed: Array<Record<string, unknown>>;
  readonly ended: string[];
};

function createTestProfiler(): {
  readonly profiler: ShellProfiler;
  readonly interactions: RecordedInteraction[];
} {
  const interactions: RecordedInteraction[] = [];
  const profiler = {
    startInteraction(
      category: { readonly inventory_id: string; readonly subtype: string },
      context: Record<string, unknown> = {},
    ) {
      const record: RecordedInteraction = {
        category,
        context,
        committed: [],
        ended: [],
      };
      interactions.push(record);
      return {
        request(signal?: AbortSignal) {
          return {
            ...(signal === undefined ? {} : { signal }),
            trace: {
              trace_id: "trace-1" as never,
              action_id: "action-1" as never,
              request_id: "req-1" as never,
            },
          };
        },
        startSpan: () => () => {},
        modelPublished: () => {},
        resultCommitted(result: Record<string, unknown>) {
          record.committed.push(result);
        },
        end(reason: string) {
          record.ended.push(reason);
        },
      };
    },
    observeSpan: () => {},
    observeRequest: () => {},
  } as unknown as ShellProfiler;
  return { profiler, interactions };
}

function makeFakeWindow() {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  return {
    windowObj: {
      addEventListener(type: string, listener: (event: unknown) => void) {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(listener);
      },
      removeEventListener(type: string, listener: (event: unknown) => void) {
        listeners.get(type)?.delete(listener);
      },
    } as unknown as typeof globalThis & Window,
    emit(type: string, event: unknown) {
      for (const listener of listeners.get(type) ?? []) listener(event);
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

it("exports all 6 I08 layout interaction categories", () => {
  expect(layoutInteraction).toEqual({
    scrollFrame: { inventory_id: "I08", subtype: "scrollFrame" },
    scrollSettled: { inventory_id: "I08", subtype: "scrollSettled" },
    resizeFrame: { inventory_id: "I08", subtype: "resizeFrame" },
    resizeSettled: { inventory_id: "I08", subtype: "resizeSettled" },
    moveDivider: { inventory_id: "I08", subtype: "moveDivider" },
    toggleGroup: { inventory_id: "I08", subtype: "toggleGroup" },
  });
});

it("emits presented_frame and debounced layout_complete receipts for scroll and resize observers, and supersedes on dispose", () => {
  const { profiler, interactions } = createTestProfiler();
  let nextId = 1;
  const frames = new Map<number, () => void>();
  const timers = new Map<number, () => void>();
  const clearedTimers: number[] = [];
  const canceledFrames: number[] = [];

  const observer = createFrameSettleObserver({
    profiler,
    frameCategory: layoutInteraction.scrollFrame,
    settledCategory: layoutInteraction.scrollSettled,
    getMode: () => "full",
    settleMs: 120,
    requestFrame: (cb) => {
      const id = nextId++;
      frames.set(id, cb);
      return id;
    },
    cancelFrame: (id) => {
      canceledFrames.push(id);
      frames.delete(id);
    },
    setTimer: (cb) => {
      const id = nextId++;
      timers.set(id, cb);
      return id as never;
    },
    clearTimer: (id) => {
      clearedTimers.push(id as unknown as number);
      timers.delete(id as unknown as number);
    },
  });

  // Coalesce bursts within a single frame while debouncing the settled timer.
  observer.notify("pointer");
  observer.notify("pointer");
  expect(interactions).toHaveLength(2);
  expect(clearedTimers).toHaveLength(1);
  expect(interactions[0]?.category).toEqual(layoutInteraction.scrollFrame);
  expect(interactions[1]?.category).toEqual(layoutInteraction.scrollSettled);

  const frameCbs = [...frames.values()];
  frames.clear();
  for (const cb of frameCbs) cb();
  expect(interactions[0]?.committed).toEqual([
    { render_stage: "presented_frame", correct: true, outcome: "completed" },
  ]);
  expect(interactions[0]?.ended).toEqual(["completed"]);
  expect(interactions[1]?.committed).toEqual([]);

  const timerCbs = [...timers.values()];
  timers.clear();
  for (const cb of timerCbs) cb();
  expect(interactions[1]?.committed).toEqual([
    { render_stage: "layout_complete", correct: true, outcome: "completed" },
  ]);
  expect(interactions[1]?.ended).toEqual(["completed"]);

  const resize = createFrameSettleObserver({
    profiler,
    frameCategory: layoutInteraction.resizeFrame,
    settledCategory: layoutInteraction.resizeSettled,
    getMode: () => "compact",
    requestFrame: (cb) => {
      const id = nextId++;
      frames.set(id, cb);
      return id;
    },
    cancelFrame: (id) => {
      canceledFrames.push(id);
      frames.delete(id);
    },
    setTimer: (cb) => {
      const id = nextId++;
      timers.set(id, cb);
      return id as never;
    },
    clearTimer: (id) => {
      clearedTimers.push(id as unknown as number);
      timers.delete(id as unknown as number);
    },
  });

  resize.notify("unknown");
  expect(interactions).toHaveLength(4);
  expect(interactions[2]?.category).toEqual(layoutInteraction.resizeFrame);
  expect(interactions[3]?.category).toEqual(layoutInteraction.resizeSettled);
  resize.dispose();
  expect(canceledFrames.length).toBeGreaterThanOrEqual(1);
  expect(interactions[2]?.ended).toEqual(["superseded"]);
  expect(interactions[3]?.ended).toEqual(["superseded"]);

  resize.notify("unknown");
  expect(interactions).toHaveLength(4);
});

it("clamps detail pane width between min, max, and 50% of container width", () => {
  expect(clampDetailWidth(200, 1400)).toBe(DETAIL_WIDTH_MIN);
  expect(clampDetailWidth(700, 1400)).toBe(DETAIL_WIDTH_MAX);
  expect(clampDetailWidth(550, 1000)).toBe(500);
  expect(clampDetailWidth(550, 400)).toBe(DETAIL_WIDTH_MIN);
  expect(clampDetailWidth(520.6, 0)).toBe(521);
});

it("moves divider via pointer drag and keyboard without starting per-frame interactions, and supersedes cancelled drags", () => {
  const prevWindow = globalThis.window;
  const fakeWindow = makeFakeWindow();
  globalThis.window = fakeWindow.windowObj;
  try {
    const { profiler, interactions } = createTestProfiler();
    const styles = new Map<string, string>();
    const attrs = new Map<string, string>();
    let layoutMeasured = 0;
    const shell = {
      style: {
        setProperty: (name: string, value: string) => styles.set(name, value),
      },
      getBoundingClientRect: () => {
        layoutMeasured += 1;
        return { width: 1400 } as DOMRect;
      },
    } as unknown as HTMLElement;
    const separator = {
      setAttribute: (name: string, value: string) => attrs.set(name, value),
    } as unknown as HTMLElement;

    let compact = false;
    const controller = createDividerController({
      profiler,
      shellRef: { current: shell },
      separatorRef: { current: separator },
      getCompact: () => compact,
      step: 20,
    });

    // Non-primary pointer button does nothing.
    controller.onPointerDown({
      button: 2,
      clientX: 500,
      preventDefault: () => {},
    });
    expect(interactions).toHaveLength(0);

    controller.onPointerDown({
      button: 0,
      clientX: 500,
      preventDefault: () => {},
    });
    expect(interactions).toHaveLength(1);
    expect(interactions[0]?.category).toEqual(layoutInteraction.moveDivider);
    expect(interactions[0]?.context.input_kind).toBe("pointer");

    fakeWindow.emit("pointermove", { clientX: 430 });
    expect(controller.currentWidth()).toBe(DETAIL_WIDTH_DEFAULT + 70);
    expect(styles.get("--detail-width")).toBe("470px");
    expect(attrs.get("aria-valuenow")).toBe("470");
    // No extra interactions started during pointermove frames.
    expect(interactions).toHaveLength(1);

    const beforeUpMeasure = layoutMeasured;
    fakeWindow.emit("pointerup", { clientX: 410 });
    expect(controller.currentWidth()).toBe(490);
    expect(styles.get("--detail-width")).toBe("490px");
    expect(attrs.get("aria-valuenow")).toBe("490");
    expect(layoutMeasured).toBeGreaterThan(beforeUpMeasure);
    expect(interactions[0]?.committed).toEqual([
      { render_stage: "layout_complete", correct: true, outcome: "completed" },
    ]);
    expect(interactions[0]?.ended).toEqual(["completed"]);
    expect(fakeWindow.listenerCount("pointermove")).toBe(0);

    // Keyboard controls: ArrowLeft increases width, ArrowRight decreases, Home/End snap to bounds.
    controller.onKeyDown({ key: "ArrowLeft", preventDefault: () => {} });
    expect(controller.currentWidth()).toBe(510);
    expect(interactions[1]?.category).toEqual(layoutInteraction.moveDivider);
    expect(interactions[1]?.context.input_kind).toBe("keyboard");
    expect(interactions[1]?.ended).toEqual(["completed"]);

    controller.onKeyDown({ key: "ArrowRight", preventDefault: () => {} });
    expect(controller.currentWidth()).toBe(490);

    controller.onKeyDown({ key: "Home", preventDefault: () => {} });
    expect(controller.currentWidth()).toBe(DETAIL_WIDTH_MIN);

    controller.onKeyDown({ key: "End", preventDefault: () => {} });
    expect(controller.currentWidth()).toBe(DETAIL_WIDTH_MAX);

    const countBeforeIgnoredKey = interactions.length;
    controller.onKeyDown({ key: "Enter", preventDefault: () => {} });
    expect(interactions).toHaveLength(countBeforeIgnoredKey);

    // pointercancel and dispose supersede any in-flight drag.
    controller.onPointerDown({
      button: 0,
      clientX: 400,
      preventDefault: () => {},
    });
    const canceledIdx = interactions.length - 1;
    fakeWindow.emit("pointercancel", {});
    expect(interactions[canceledIdx]?.ended).toEqual(["superseded"]);

    controller.onPointerDown({
      button: 0,
      clientX: 400,
      preventDefault: () => {},
    });
    const disposedIdx = interactions.length - 1;
    controller.dispose();
    expect(interactions[disposedIdx]?.ended).toEqual(["superseded"]);

    compact = true;
    const beforeCompact = interactions.length;
    controller.onKeyDown({ key: "ArrowLeft", preventDefault: () => {} });
    controller.onPointerDown({
      button: 0,
      clientX: 400,
      preventDefault: () => {},
    });
    expect(interactions).toHaveLength(beforeCompact);
  } finally {
    globalThis.window = prevWindow;
  }
});

it("toggles collapsed group membership immutably and renders semantic group toggles in TaskList", () => {
  const initial = new Set(["P1"]);
  const afterRemove = toggleCollapsedGroup(initial, "P1");
  expect(afterRemove.has("P1")).toBe(false);
  expect(initial.has("P1")).toBe(true);

  const afterAdd = toggleCollapsedGroup(afterRemove, "P2");
  expect(afterAdd.has("P2")).toBe(true);
  expect(afterRemove.has("P2")).toBe(false);

  const at = "2026-11-13T15:00:00Z";
  const profileId = "work" as Task["profile_id"];
  const t1 = fixtureTask({
    id: "00000000-0000-0000-0000-000000000001" as Task["id"],
    profile_id: profileId,
    priority: "P1",
  });
  const t2 = fixtureTask({
    id: "00000000-0000-0000-0000-000000000002" as Task["id"],
    profile_id: profileId,
    priority: "P2",
  });
  const bootstrap = {
    kind: "bootstrap",
    profile_id: profileId,
    cursor: "initial/1",
    through: { generation: "initial", seq: 1 },
    view_clock: { now: at, day: "2026-11-13", time_zone: "UTC" },
    tasks: [t1, t2],
    dependencies: [],
    graph: [t1, t2].map((task) => ({
      task_id: task.id,
      ready: true,
      blocked: false,
      open_blocker_count: 0,
      remaining_energy: { energy: 0, unweighted: 0 },
    })),
    catalog: {
      profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
      projects: [],
      tags: [],
      counts: { all: 2, today: 0, overdue: 0, scheduled: 0, inbox: 2 },
      views: {
        all: [
          { name: "P1", task_ids: [t1.id] },
          { name: "P2", task_ids: [t2.id] },
        ],
        today: [
          { name: "Overdue", task_ids: [] },
          { name: "Due today", task_ids: [] },
          { name: "Scheduled today", task_ids: [] },
        ],
        overdue: [{ name: "Overdue", task_ids: [] }],
        scheduled: [{ name: "Scheduled", task_ids: [] }],
        inbox: [{ name: "Inbox", task_ids: [] }],
      },
      dependency_order: [t1.id, t2.id],
      lightest_first: [t1.id, t2.id],
    },
  } as unknown as Bootstrap;
  const snapshot = profileSnapshotFromBootstrap(bootstrap);
  const result: CatalogSearchResult = {
    kind: "catalog",
    cursor: snapshot.cursor,
    typedWords: [],
    groups: snapshot.catalog.views.all,
    tasks: [t1, t2],
    counts: snapshot.catalog.counts,
  };
  const html = renderToStaticMarkup(
    createElement(TaskList, {
      result,
      snapshot,
      selected: undefined,
      pending: new Set<Task["id"]>(),
      canWrite: true,
      bridge: { copyText: async () => undefined } as never,
      session: {} as never,
      open: () => undefined,
    }),
  );
  expect(html).toContain(
    '<button type="button" class="task-group-toggle" aria-expanded="true">P1</button>',
  );
  expect(html).toContain(
    '<button type="button" class="task-group-toggle" aria-expanded="true">P2</button>',
  );
});

it("renders semantic vertical divider hr in Wide mode when detail is visible, and omits it in Compact or takeover", () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevMatch = globalThis.matchMedia;
  try {
    const draw = (compact: boolean, takeover = false) => {
      globalThis.document = {
        documentElement: { dataset: {} },
        addEventListener() {},
        removeEventListener() {},
      } as unknown as Document;
      globalThis.window = {
        addEventListener() {},
        removeEventListener() {},
      } as unknown as typeof globalThis & Window;
      globalThis.matchMedia = ((query: string) => ({
        matches: compact,
        media: query,
        addEventListener() {},
        removeEventListener() {},
      })) as unknown as typeof matchMedia;
      return renderToStaticMarkup(
        createElement(Shell, {
          setCompact: async () => {},
          detail: createElement("p", null, "the details"),
          takeover: takeover ? createElement("p", null, "takeover") : undefined,
        }),
      );
    };

    const wide = draw(false, false);
    expect(wide).toContain('<hr class="shell-divider"');
    expect(wide).toContain('aria-orientation="vertical"');
    expect(wide).toContain('aria-label="Resize detail pane"');
    expect(wide).toContain('aria-valuenow="400"');

    expect(draw(true, false)).not.toContain("shell-divider");
    expect(draw(false, true)).not.toContain("shell-divider");
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.matchMedia = prevMatch;
  }
});

it("preserves custom initialWidth in createDividerController for separator aria-valuenow sync", () => {
  const controller = createDividerController({
    shellRef: { current: null },
    separatorRef: { current: null },
    getCompact: () => false,
    initialWidth: 510,
  });
  expect(controller.currentWidth()).toBe(510);
});

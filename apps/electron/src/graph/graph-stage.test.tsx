import { expect, it, vi } from "@effect/vitest";
import { createClientProfiler, type ProfileSnapshot } from "@todo/client-core";
import { type DiagnosticEvent, DiagnosticRunId } from "@todo/profiler";
import { renderToStaticMarkup } from "react-dom/server";
import type { ShellInteraction } from "../shell/interaction.ts";
import { cut, diamond, graphOf, id } from "./graph-fixture.ts";
import {
  createObservationSlot,
  flushGraphReceipts,
  type PendingGraphReceipt,
  startGraphInteraction,
} from "./graph-interactions.ts";
import { GraphStage } from "./graph-stage.tsx";
import {
  cleanupGraphStage,
  type FetchHandle,
  type GraphStageRefs,
  loadGraphReport,
} from "./graph-stage-controller.ts";
import {
  type GraphLoadState,
  resolveActiveGraph,
} from "./graph-stage-state.ts";

const snapshot = {
  ...cut(diamond.tasks, diamond.waits),
  catalog: { projects: [] },
} as unknown as ProfileSnapshot;

const stubSession = {
  readTaskGraph: async () => ({ kind: "aborted" as const }),
  queryTasks: () => undefined,
  submitTaskIntent: () => undefined,
};

const draw = (
  canWrite = true,
  extra: Partial<Parameters<typeof GraphStage>[0]> = {},
) =>
  renderToStaticMarkup(
    <GraphStage
      session={stubSession}
      snapshot={snapshot}
      root={id("top")}
      compact={false}
      online
      canWrite={canWrite}
      close={() => undefined}
      openTask={() => undefined}
      copyText={async () => undefined}
      {...extra}
    />,
  );

function testProfiler() {
  const events: DiagnosticEvent[] = [];
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;
  const profiler = createClientProfiler({
    run: {
      run_id: DiagnosticRunId.make("00000000-0000-4000-8000-000000000002"),
      process_role: "electron.renderer",
      build_id: "dev",
      contract_id: "unknown",
      mode: "full",
      input_kind: "unknown",
      workload: "unknown",
    },
    observe: (event) => events.push(event),
  });
  return { profiler, events };
}

function makeRefs(online = true, snap = snapshot): GraphStageRefs {
  return {
    mounted: { current: true },
    fetchRef: { current: null as FetchHandle | null },
    fetchId: { current: 0 },
    pendingReceipts: { current: [] as PendingGraphReceipt[] },
    latestSnapshot: { current: snap },
    latestOnline: { current: online },
  };
}

it("renders the focusable host, stage landmark, and gates Edit Dependencies cleanly for clean vs read-only vs dirty drafts", () => {
  const hostHtml =
    draw(true).match(/<div[^>]*class="graph-host"[^>]*>/)?.[0] ?? "";
  expect(hostHtml).toContain('tabindex="-1"');
  expect(draw(true)).toMatch(
    /^<div[^>]*class="graph-host"[^>]*><section class="graph-stage" data-testid="dependency-graph"/,
  );
  const editButton = (html: string) =>
    html.match(/<button[^>]*>Edit Dependencies…<\/button>/)?.[0] ?? "";
  const cleanHtml = draw(true);
  expect(editButton(cleanHtml)).not.toContain("aria-disabled");
  expect(cleanHtml).toContain('class="dependency-dialog-anchor"');
  expect(editButton(draw(false))).toContain('aria-disabled="true"');
  const dirtyHtml = draw(true, { dirtyDrafts: new Set([id("top")]) });
  expect(editButton(dirtyHtml)).toContain('aria-disabled="true"');
  expect(editButton(dirtyHtml)).toContain(
    'title="This Task has unsaved changes in the editor. Save or discard them first."',
  );
  expect(dirtyHtml).toContain('data-testid="dependency-graph-edit-reason"');
});

it("reads tasks.graph via session.readTaskGraph with trace options, commits receipt, and honors SSE updates", async () => {
  const { profiler, events } = testProfiler();
  const refs = makeRefs(true);
  const httpReport = graphOf(diamond.tasks, diamond.waits, "top").report;
  const readTaskGraph = vi.fn(async (_profile, _task, options) => {
    expect(options?.signal).toBeInstanceOf(AbortSignal);
    expect(options?.trace?.trace_id).toBeDefined();
    return { kind: "ok" as const, report: httpReport };
  });
  let load: GraphLoadState = { kind: "idle", root: id("top") };
  const obs = startGraphInteraction(profiler, "show");

  await loadGraphReport({
    session: { readTaskGraph },
    refs,
    targetRoot: id("top"),
    observation: obs,
    setLoad: (next) => {
      load = next;
    },
    queueReceipt: (interaction, outcome = "completed") => {
      if (interaction)
        refs.pendingReceipts.current.push({ interaction, outcome });
    },
  });

  expect(readTaskGraph).toHaveBeenCalledTimes(1);
  expect(readTaskGraph).toHaveBeenCalledWith(
    snapshot.profile_id,
    id("top"),
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(load).toMatchObject({ kind: "ready", report: httpReport });

  flushGraphReceipts(
    { getBoundingClientRect: () => ({}) as DOMRect } as HTMLElement,
    refs.pendingReceipts.current,
  );
  expect(
    events.some(
      (e) =>
        e.name === "ui.result.committed" &&
        e.category.subtype === "showDependencyDiagram" &&
        e.outcome === "completed",
    ),
  ).toBe(true);

  const patched = { ...snapshot, tasks: new Map(snapshot.tasks) };
  const snapFallback = graphOf(diamond.tasks, diamond.waits, "top");
  expect(resolveActiveGraph(load, snapFallback, patched, id("top"))).toBe(
    snapFallback,
  );
});

it("handles failure + Retry (retryGraph) and aborts + supersedes unsettled work on unmount", async () => {
  const { profiler, events } = testProfiler();
  const refs = makeRefs(true);
  let rejectPending: (() => void) | undefined;
  let capturedSignal: AbortSignal | undefined;
  const readTaskGraph = vi
    .fn()
    .mockResolvedValueOnce({ kind: "failed" as const, message: "Server down" })
    .mockImplementationOnce(
      (_p, _t, options) =>
        new Promise((resolve) => {
          capturedSignal = options?.signal;
          rejectPending = () => resolve({ kind: "aborted" as const });
        }),
    );

  let load: GraphLoadState = { kind: "idle", root: id("top") };
  const setLoad = (next: GraphLoadState) => {
    load = next;
  };
  const queueReceipt = (
    interaction: ReturnType<typeof startGraphInteraction>,
    outcome: "completed" | "failed" = "completed",
  ) => {
    if (interaction)
      refs.pendingReceipts.current.push({ interaction, outcome });
  };

  await loadGraphReport({
    session: { readTaskGraph },
    refs,
    targetRoot: id("top"),
    observation: startGraphInteraction(profiler, "show"),
    setLoad,
    queueReceipt,
  });
  expect(load).toEqual({
    kind: "error",
    root: id("top"),
    message: "Server down",
  });
  flushGraphReceipts(null, refs.pendingReceipts.current);

  const retryObs = startGraphInteraction(profiler, "retry");
  const retryPromise = loadGraphReport({
    session: { readTaskGraph },
    refs,
    targetRoot: id("top"),
    observation: retryObs,
    setLoad,
    queueReceipt,
  });

  cleanupGraphStage(refs);
  expect(capturedSignal?.aborted).toBe(true);
  rejectPending?.();
  await retryPromise;

  expect(
    events.some(
      (e) =>
        e.name === "ui.action.ended" &&
        e.category.subtype === "retryGraph" &&
        e.outcome === "superseded",
    ),
  ).toBe(true);
});

it("handles 404 not_found, offline snapshot mode, and stale_scope superseding", async () => {
  const { profiler, events } = testProfiler();
  const setLoad = vi.fn();
  const queueReceipt = vi.fn(
    (
      refs: GraphStageRefs,
      interaction: ReturnType<typeof startGraphInteraction>,
      outcome: "completed" | "failed" = "completed",
    ) => {
      if (interaction)
        refs.pendingReceipts.current.push({ interaction, outcome });
    },
  );

  // Offline mode skips readTaskGraph and completes showDependencyDiagram via snapshot fallback.
  const offlineRefs = makeRefs(false);
  const offlineRead = vi.fn();
  await loadGraphReport({
    session: { readTaskGraph: offlineRead },
    refs: offlineRefs,
    targetRoot: id("top"),
    observation: startGraphInteraction(profiler, "show"),
    setLoad,
    queueReceipt: (i, o) => queueReceipt(offlineRefs, i, o),
  });
  expect(offlineRead).not.toHaveBeenCalled();
  expect(setLoad).toHaveBeenCalledWith({ kind: "idle", root: id("top") });
  flushGraphReceipts(null, offlineRefs.pendingReceipts.current);
  expect(
    events.some(
      (e) =>
        e.name === "ui.result.committed" &&
        e.category.subtype === "showDependencyDiagram" &&
        e.outcome === "completed",
    ),
  ).toBe(true);

  // 404 transitions to not_found and commits failed receipt.
  const notFoundRefs = makeRefs(true);
  await loadGraphReport({
    session: {
      readTaskGraph: async () => ({
        kind: "not_found",
        message: "Task deleted",
      }),
    },
    refs: notFoundRefs,
    targetRoot: id("top"),
    observation: startGraphInteraction(profiler, "retry"),
    setLoad,
    queueReceipt: (i, o) => queueReceipt(notFoundRefs, i, o),
  });
  expect(setLoad).toHaveBeenCalledWith({
    kind: "not_found",
    root: id("top"),
    message: "Task deleted",
  });
  flushGraphReceipts(null, notFoundRefs.pendingReceipts.current);
  expect(
    events.some(
      (e) =>
        e.name === "ui.result.committed" &&
        e.category.subtype === "retryGraph" &&
        e.outcome === "failed",
    ),
  ).toBe(true);

  // stale_scope supersedes unsettled observation without committing completed/failed result.
  const staleRefs = makeRefs(true);
  await loadGraphReport({
    session: {
      readTaskGraph: async () => ({ kind: "stale_scope" }),
    },
    refs: staleRefs,
    targetRoot: id("top"),
    observation: startGraphInteraction(profiler, "show"),
    setLoad,
    queueReceipt: (i, o) => queueReceipt(staleRefs, i, o),
  });
  expect(
    events.some(
      (e) =>
        e.name === "ui.action.ended" &&
        e.category.subtype === "showDependencyDiagram" &&
        e.outcome === "superseded",
    ),
  ).toBe(true);

  // Starting a second read while the first is in flight aborts the first and supersedes its receipt.
  const replaceRefs = makeRefs(true);
  let firstSignal: AbortSignal | undefined;
  let resolveFirst: (() => void) | undefined;
  const firstRead = loadGraphReport({
    session: {
      readTaskGraph: (_p, _t, opts) =>
        new Promise((resolve) => {
          firstSignal = opts?.signal;
          resolveFirst = () => resolve({ kind: "aborted" });
        }),
    },
    refs: replaceRefs,
    targetRoot: id("top"),
    observation: startGraphInteraction(profiler, "retry"),
    setLoad,
    queueReceipt: (i, o) => queueReceipt(replaceRefs, i, o),
  });
  await loadGraphReport({
    session: {
      readTaskGraph: async () => ({
        kind: "ok",
        report: graphOf(diamond.tasks, diamond.waits, "left").report,
      }),
    },
    refs: replaceRefs,
    targetRoot: id("left"),
    setLoad,
    queueReceipt: (i, o) => queueReceipt(replaceRefs, i, o),
  });
  expect(firstSignal?.aborted).toBe(true);
  resolveFirst?.();
  await firstRead;
});

function spyInteraction() {
  const end = vi.fn();
  const resultCommitted = vi.fn();
  const interaction = {
    request: vi.fn((signal?: AbortSignal) => (signal ? { signal } : {})),
    startSpan: vi.fn(),
    modelPublished: vi.fn(),
    resultCommitted,
    end,
  } as unknown as ShellInteraction;
  return { interaction, end, resultCommitted };
}

it("ends in-flight fetch observation exactly once on unmount or superseding load", async () => {
  const unmountObs = spyInteraction();
  const unmountRefs = makeRefs(true);
  let resolveAborted: (() => void) | undefined;
  const unmountPromise = loadGraphReport({
    session: {
      readTaskGraph: () =>
        new Promise((resolve) => {
          resolveAborted = () => resolve({ kind: "aborted" });
        }),
    },
    refs: unmountRefs,
    targetRoot: id("top"),
    observation: unmountObs.interaction,
    setLoad: vi.fn(),
    queueReceipt: (i, o = "completed") => {
      if (i)
        unmountRefs.pendingReceipts.current.push({
          interaction: i,
          outcome: o,
        });
    },
  });
  cleanupGraphStage(unmountRefs);
  resolveAborted?.();
  await unmountPromise;
  expect(unmountObs.end).toHaveBeenCalledTimes(1);
  expect(unmountObs.end).toHaveBeenCalledWith("superseded");
  expect(unmountObs.resultCommitted).not.toHaveBeenCalled();

  const supersededObs = spyInteraction();
  const replaceRefs = makeRefs(true);
  let resolveFirst: (() => void) | undefined;
  const firstPromise = loadGraphReport({
    session: {
      readTaskGraph: () =>
        new Promise((resolve) => {
          resolveFirst = () => resolve({ kind: "aborted" });
        }),
    },
    refs: replaceRefs,
    targetRoot: id("top"),
    observation: supersededObs.interaction,
    setLoad: vi.fn(),
    queueReceipt: (i, o = "completed") => {
      if (i)
        replaceRefs.pendingReceipts.current.push({
          interaction: i,
          outcome: o,
        });
    },
  });
  await loadGraphReport({
    session: {
      readTaskGraph: async () => ({
        kind: "ok",
        report: graphOf(diamond.tasks, diamond.waits, "left").report,
      }),
    },
    refs: replaceRefs,
    targetRoot: id("left"),
    setLoad: vi.fn(),
    queueReceipt: (i, o = "completed") => {
      if (i)
        replaceRefs.pendingReceipts.current.push({
          interaction: i,
          outcome: o,
        });
    },
  });
  resolveFirst?.();
  await firstPromise;
  expect(supersededObs.end).toHaveBeenCalledTimes(1);
  expect(supersededObs.end).toHaveBeenCalledWith("superseded");
  expect(supersededObs.resultCommitted).not.toHaveBeenCalled();
});

it("transfers initial observation ownership cleanly so workspace unmount never double-ends", async () => {
  // 1) After load settles: stage commits once; subsequent stage + workspace unmounts end 0 extra times.
  const settledSpy = spyInteraction();
  const settledSlot = createObservationSlot();
  settledSlot.set(settledSpy.interaction);
  const settledRefs = makeRefs(true);
  await loadGraphReport({
    session: {
      readTaskGraph: async () => ({
        kind: "ok",
        report: graphOf(diamond.tasks, diamond.waits, "top").report,
      }),
    },
    refs: settledRefs,
    targetRoot: id("top"),
    observation: settledSlot.take(),
    setLoad: vi.fn(),
    queueReceipt: (i, o = "completed") => {
      if (i)
        settledRefs.pendingReceipts.current.push({
          interaction: i,
          outcome: o,
        });
    },
  });
  flushGraphReceipts(null, settledRefs.pendingReceipts.current);
  cleanupGraphStage(settledRefs);
  settledSlot.dispose();
  expect(settledSpy.resultCommitted).toHaveBeenCalledTimes(1);
  expect(settledSpy.end).toHaveBeenCalledTimes(1);
  expect(settledSpy.end).toHaveBeenCalledWith("completed");

  // 2) While still loading: stage claims ownership, stage unmount ends once, workspace dispose is a no-op.
  const loadingSpy = spyInteraction();
  const loadingSlot = createObservationSlot();
  loadingSlot.set(loadingSpy.interaction);
  const loadingRefs = makeRefs(true);
  let resolveAborted: (() => void) | undefined;
  const pendingLoad = loadGraphReport({
    session: {
      readTaskGraph: () =>
        new Promise((resolve) => {
          resolveAborted = () => resolve({ kind: "aborted" });
        }),
    },
    refs: loadingRefs,
    targetRoot: id("top"),
    observation: loadingSlot.take(),
    setLoad: vi.fn(),
    queueReceipt: (i, o = "completed") => {
      if (i)
        loadingRefs.pendingReceipts.current.push({
          interaction: i,
          outcome: o,
        });
    },
  });
  cleanupGraphStage(loadingRefs);
  loadingSlot.dispose();
  resolveAborted?.();
  await pendingLoad;
  expect(loadingSpy.resultCommitted).not.toHaveBeenCalled();
  expect(loadingSpy.end).toHaveBeenCalledTimes(1);
  expect(loadingSpy.end).toHaveBeenCalledWith("superseded");

  // 3) Unclaimed slot (e.g. unmounted before GraphStage mounted): dispose supersedes once.
  const unclaimedSpy = spyInteraction();
  const unclaimedSlot = createObservationSlot();
  unclaimedSlot.set(unclaimedSpy.interaction);
  unclaimedSlot.dispose();
  unclaimedSlot.dispose();
  expect(unclaimedSpy.end).toHaveBeenCalledTimes(1);
  expect(unclaimedSpy.end).toHaveBeenCalledWith("superseded");
});

it("adopts a matching PrefetchedGraphFetch without calling readTaskGraph twice and aborts mismatched or offline prefetches", async () => {
  const { profiler, events } = testProfiler();
  const refs = makeRefs(true);
  const httpReport = graphOf(diamond.tasks, diamond.waits, "top").report;
  const prefetchLife = new AbortController();
  const prefetchObs = startGraphInteraction(profiler, "show");
  const readTaskGraph = vi.fn();
  let load: GraphLoadState = { kind: "idle", root: id("top") };

  await loadGraphReport({
    session: { readTaskGraph },
    refs,
    targetRoot: id("top"),
    prefetched: {
      profileId: snapshot.profile_id,
      root: id("top"),
      tasksRef: snapshot.tasks,
      dependenciesRef: snapshot.dependencies,
      life: prefetchLife,
      promise: Promise.resolve({ kind: "ok", report: httpReport }),
      observation: prefetchObs,
    },
    setLoad: (next) => {
      load = next;
    },
    queueReceipt: (interaction, outcome = "completed") => {
      if (interaction)
        refs.pendingReceipts.current.push({ interaction, outcome });
    },
  });

  expect(readTaskGraph).not.toHaveBeenCalled();
  expect(prefetchLife.signal.aborted).toBe(false);
  expect(load).toMatchObject({ kind: "ready", report: httpReport });
  flushGraphReceipts(
    { getBoundingClientRect: () => ({}) as DOMRect } as HTMLElement,
    refs.pendingReceipts.current,
  );
  expect(
    events.some(
      (e) =>
        e.name === "ui.result.committed" &&
        e.category.subtype === "showDependencyDiagram" &&
        e.outcome === "completed",
    ),
  ).toBe(true);

  // Mismatched root aborts and supersedes the prefetch, then starts a fresh readTaskGraph for targetRoot.
  const mismatchLife = new AbortController();
  const mismatchSpy = {
    resultCommitted: vi.fn(),
    end: vi.fn(),
    request: vi.fn(() => ({})),
  };
  const fallbackRead = vi.fn(async () => ({ kind: "aborted" as const }));
  await loadGraphReport({
    session: { readTaskGraph: fallbackRead },
    refs: makeRefs(true),
    targetRoot: id("left"),
    prefetched: {
      profileId: snapshot.profile_id,
      root: id("top"),
      tasksRef: snapshot.tasks,
      dependenciesRef: snapshot.dependencies,
      life: mismatchLife,
      promise: Promise.resolve({ kind: "aborted" as const }),
      observation: mismatchSpy as unknown as ShellInteraction,
    },
    setLoad: vi.fn(),
    queueReceipt: vi.fn(),
  });
  expect(mismatchLife.signal.aborted).toBe(true);
  expect(mismatchSpy.end).toHaveBeenCalledWith("superseded");
  expect(fallbackRead).toHaveBeenCalledTimes(1);

  // Offline mode aborts even a matching prefetch without calling session.readTaskGraph.
  const offlineLife = new AbortController();
  const offlineRefs = makeRefs(false);
  const offlineSpy = {
    resultCommitted: vi.fn(),
    end: vi.fn(),
    result: vi.fn(),
    request: vi.fn(() => ({})),
  };
  await loadGraphReport({
    session: { readTaskGraph: vi.fn() },
    refs: offlineRefs,
    targetRoot: id("top"),
    prefetched: {
      profileId: snapshot.profile_id,
      root: id("top"),
      tasksRef: snapshot.tasks,
      dependenciesRef: snapshot.dependencies,
      life: offlineLife,
      promise: Promise.resolve({ kind: "ok", report: httpReport }),
      observation: offlineSpy as unknown as ShellInteraction,
    },
    setLoad: vi.fn(),
    queueReceipt: (i, o = "completed") => {
      if (i)
        offlineRefs.pendingReceipts.current.push({
          interaction: i,
          outcome: o,
        });
    },
  });
  expect(offlineLife.signal.aborted).toBe(true);
  expect(offlineRefs.pendingReceipts.current).toHaveLength(1);
});

it("renders GraphStage directly in ready state from takeResolvedOpen without re-fetching tasks.graph", () => {
  const { profiler } = testProfiler();
  const httpReport = graphOf(diamond.tasks, diamond.waits, "top").report;
  const readTaskGraph = vi.fn(async () => ({ kind: "aborted" as const }));
  const obs = startGraphInteraction(profiler, "show");
  const takeResolvedOpen = vi.fn(() => ({
    load: {
      kind: "ready" as const,
      root: id("top"),
      report: httpReport,
      tasksRef: snapshot.tasks,
      dependenciesRef: snapshot.dependencies,
    },
    observation: obs,
    outcome: "completed" as const,
  }));

  const html = renderToStaticMarkup(
    <GraphStage
      session={{ ...stubSession, readTaskGraph }}
      snapshot={snapshot}
      root={id("top")}
      compact={false}
      online
      canWrite={true}
      close={() => undefined}
      openTask={() => undefined}
      copyText={async () => undefined}
      takeResolvedOpen={takeResolvedOpen}
    />,
  );

  expect(takeResolvedOpen).toHaveBeenCalledTimes(1);
  expect(readTaskGraph).not.toHaveBeenCalled();
  expect(html).toContain('data-testid="dependency-graph"');
  expect(html).not.toContain("Loading graph");
  obs?.end("superseded");
});

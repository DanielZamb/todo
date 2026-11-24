import { expect, it, vi } from "@effect/vitest";
import { createClientProfiler, type ProfileSnapshot } from "@todo/client-core";
import { type DiagnosticEvent, DiagnosticRunId } from "@todo/profiler";
import { renderToStaticMarkup } from "react-dom/server";
import { cut, diamond, graphOf, id } from "./graph-fixture.ts";
import {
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

const draw = (canWrite = true) =>
  renderToStaticMarkup(
    <GraphStage
      snapshot={snapshot}
      root={id("top")}
      compact={false}
      online
      canWrite={canWrite}
      close={() => undefined}
      openTask={() => undefined}
      editDependencies={() => undefined}
      copyText={async () => undefined}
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

it("renders the focusable host, stage landmark, and gates Edit Dependencies separately from online reads", () => {
  const hostHtml =
    draw(true).match(/<div[^>]*class="graph-host"[^>]*>/)?.[0] ?? "";
  expect(hostHtml).toContain('tabindex="-1"');
  expect(draw(true)).toMatch(
    /^<div[^>]*class="graph-host"[^>]*><section class="graph-stage" data-testid="dependency-graph"/,
  );
  const editButton = (html: string) =>
    html.match(/<button[^>]*>Edit Dependencies…<\/button>/)?.[0] ?? "";
  expect(editButton(draw(true))).not.toContain("aria-disabled");
  expect(editButton(draw(false))).toContain('aria-disabled="true"');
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

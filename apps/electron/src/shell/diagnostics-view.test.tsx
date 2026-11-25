import { expect, it } from "@effect/vitest";
import type { DiagnosticsSnapshot } from "@todo/profiler";
import { Dialog } from "@ui-sdk/react/dialog";
import { renderToStaticMarkup } from "react-dom/server";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { DiagnosticsReadResult } from "../session/session-diagnostics.ts";
import type { DiagnosticsPaneId } from "./diagnostics-format.ts";
import { diagnosticsInteraction } from "./diagnostics-interactions.ts";
import { createDiagnosticsController } from "./diagnostics-state.ts";
import {
  type DiagnosticsBodyActions,
  DiagnosticsDialogBody,
  DiagnosticsSection,
  DiagnosticsSurface,
} from "./diagnostics-view.tsx";
import {
  DiagnosticsWindowApp,
  isDiagnosticsWindowLocation,
} from "./diagnostics-window-app.tsx";
import type { ShellProfiler } from "./interaction.ts";

const loadText = async (path: string) => {
  const url = new URL(path, import.meta.url);
  const mod = (
    globalThis as {
      readonly process?: {
        readonly getBuiltinModule?: (id: string) => {
          readFileSync(u: URL, enc: "utf8"): string;
        };
      };
    }
  ).process?.getBuiltinModule?.("node:fs");
  return mod ? mod.readFileSync(url, "utf8") : (await fetch(url)).text();
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function fullSnapshot(): DiagnosticsSnapshot {
  return {
    generated_at: "2026-11-24T12:00:00.000Z" as never,
    poll_interval_ms: 1000,
    runtime: {
      version: "0.9.4",
      started_at: "2026-11-24T10:00:00.000Z" as never,
      uptime_seconds: 7200,
      memory_bytes: 33_554_432,
    },
    profiles: [{ id: "work" as never, name: "Work" }],
    deleted_profiles: [{ id: "old" as never, name: "Old" }],
    storage: {
      database_bytes: 131_072,
      wal_bytes: 16_384,
      snapshot_bytes: 65_536,
      external_id_tasks: 5,
      attachments: 3,
      attachment_store_bytes: 24_576,
      last_snapshot: {
        id: "snap-1" as never,
        created_at: "2026-11-24T11:30:00.000Z" as never,
        seq: 42,
        size: 65_536,
        schema_version: 2,
      },
      restore_generation: "gen-42",
      journal_pending: true,
      tables: [{ name: "operations", count: 99 }],
      entities: [
        {
          profile: "work" as never,
          tasks: 12,
          projects: 3,
          tags: 4,
          series: 2,
          occurrences: 8,
        },
      ],
    },
    operations: {
      total: 42,
      committed: 40,
      rejected: 2,
      window_seconds: 60,
      per_second: 0.7,
      samples: [1, 2, 0],
      recent: [
        {
          seq: 42,
          type: "TaskCreated",
          profile: "work" as never,
          outcome: "committed",
          time: "2026-11-24T11:59:59.000Z" as never,
        },
        {
          seq: 41,
          type: "TaskEdited",
          profile: "work" as never,
          outcome: "rejected",
          time: "2026-11-24T11:59:50.000Z" as never,
        },
      ],
    },
    clients: [
      {
        id: 7,
        profile: "work" as never,
        kind: "electron",
        connected_since: "2026-11-24T11:00:00.000Z" as never,
        last_event_id: null,
      },
    ],
    credentials: [
      {
        id: "cred-1",
        kind: "token",
        name: "cli-agent",
        profile: null,
        scope: "read-write",
        created_at: "2026-11-24T08:00:00.000Z" as never,
        expires_at: "2026-12-24T08:00:00.000Z" as never,
        revoked_at: null,
        last_used_at: "2026-11-24T11:59:00.000Z" as never,
      },
    ],
    errors: [
      {
        id: 1,
        time: "2026-11-24T11:58:00.000Z" as never,
        code: "Conflict",
        route: "PATCH /profiles/:profile/tasks/:task",
      },
    ],
    latency: {
      window_seconds: 300,
      capacity: 2048,
      routes: [
        {
          route: "GET /diagnostics",
          count: 5,
          p50_ms: 1.2,
          p95_ms: 4.5,
          p99_ms: 25.4,
        },
      ],
      samples: [1.2, 4.5, 25.4],
    },
    scheduler: {
      next_wake_at: "2026-11-24T12:05:00.000Z" as never,
      pending_reminders: 2,
      last_reminder_fired: null,
    },
    omitted: {
      operations: 3,
      "operations.important": 1,
    },
    profiler: {
      schema_version: 2,
      run_id: "00000000-0000-4000-8000-000000000001" as never,
      enabled: true,
      window_seconds: 300,
      finished: 18,
      loss: {
        dropped_batches: 0,
        dropped_events: 0,
        expired_events: 0,
        capacity_events: 0,
        storage_failures: 0,
        duplicate_batches: 0,
        admission_bytes: 4096,
      },
      unit: "span",
      quantiles: "histogram_upper_bound",
      outcome_order: ["completed", "failed"] as never,
      histogram: {
        upper_ms: [1, 4, 8, 16, 20, 50, 100, 300, 1000, 5000, null],
        counts: [10, 4, 2, 1, 0, 1, 0, 0, 0, 0, 0],
      },
      stages: [
        {
          key: "handler",
          finished: 12,
          p50_ms: 4,
          p90_ms: 8,
          p99_ms: 16,
          outcomes: [11, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0],
        },
      ],
      categories: [
        {
          key: "I27 openDiagnostics",
          finished: 2,
          p50_ms: 8,
          p90_ms: 16,
          p99_ms: 20,
          outcomes: [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        },
      ],
      slow: [
        {
          stage: "handler",
          duration_ms: 25.4,
          outcome: "completed",
          request_id: "00000000-0000-4000-8000-000000000002" as never,
        },
      ],
      budget_bytes: 65_536,
      omitted: { "detail.recent": 2 },
      detail: {
        schema_version: 1,
        run_id: "00000000-0000-4000-8000-000000000001" as never,
        total_recent: 3,
        recent: [
          {
            stage: "handler",
            duration_ms: 3.2,
            outcome: "completed",
            operation: "diagnostics",
          },
        ],
      },
      unobserved: ["writer_lock_wait"],
    },
  };
}

const noopActions: DiagnosticsBodyActions = {
  onSelectPane: () => {},
  onSelectRow: () => {},
  onPause: () => {},
  onResume: () => {},
  onToggleFollow: () => {},
  onToggleDetail: () => {},
  onRefresh: () => {},
};

function renderBody(
  pane: DiagnosticsPaneId,
  status: Parameters<typeof DiagnosticsDialogBody>[0]["state"]["status"],
  selectedRow: string | null = null,
) {
  return renderToStaticMarkup(
    <Dialog open>
      <DiagnosticsDialogBody
        state={{
          open: true,
          pane,
          selectedRow,
          paused: false,
          following: true,
          detail: true,
          status,
        }}
        actions={noopActions}
      />
    </Dialog>,
  );
}

it("renders the Settings section trigger and all 6 Diagnostics panes with expanded row details and omitted counts", () => {
  const sectionHtml = renderToStaticMarkup(
    <DiagnosticsSection
      readDiagnostics={async () => ({ kind: "ok", snapshot: fullSnapshot() })}
      offline={false}
      reconnecting={false}
      signingOut={false}
    />,
  );
  expect(sectionHtml).toContain("Diagnostics");
  expect(sectionHtml).toContain("Open Diagnostics");

  const snap = fullSnapshot();
  const ready = { kind: "ready", snapshot: snap, refreshing: false } as const;

  const overview = renderBody("overview", ready, "profile:work");
  expect(overview).toContain("0.9.4");
  expect(overview).toContain("Omitted by budget");
  expect(overview).toContain("Profile ID");

  const storage = renderBody("storage", ready, "entity:work");
  expect(storage).toContain("128.0 KiB");
  expect(storage).toContain("gen-42");
  expect(storage).toContain("Occurrences");

  const ops = renderBody("operations", ready, "client:7");
  expect(ops).toContain("3 omitted (1 important)");
  expect(ops).toContain("Opaque cursor (Patch stream)");

  const security = renderBody("security", ready, "credential:cred-1");
  expect(security).toContain("cli-agent");
  expect(security).toContain("Expires at");

  const latency = renderBody("latency", ready, "route:GET /diagnostics");
  expect(latency).toContain("GET /diagnostics");
  expect(latency).toContain("25.4 ms");

  const profilerHtml = renderBody("profiler", ready, "recent:0:handler");
  expect(profilerHtml).toContain("2 omitted");
  expect(profilerHtml).toContain("writer_lock_wait");
  expect(profilerHtml).toContain("Action ID");

  const noProfiler = renderBody("profiler", {
    kind: "ready",
    snapshot: { ...snap, profiler: undefined },
    refreshing: false,
  });
  expect(noProfiler).toContain(
    "Server profiler recorder is not enabled on this server.",
  );
});

it("renders 403 refusal and offline read-only state without sticking on Loading", () => {
  const forbidden = renderBody("overview", {
    kind: "forbidden",
    message: "Diagnostics requires an Owner session.",
  });
  expect(forbidden).toContain("Diagnostics requires an Owner session.");
  expect(forbidden).not.toContain("Loading diagnostics…");

  const offlineWithSnap = renderBody("overview", {
    kind: "offline",
    message: "Diagnostics is offline and read-only until connection returns.",
    snapshot: fullSnapshot(),
  });
  expect(offlineWithSnap).toContain(
    "Diagnostics is offline and read-only until connection returns.",
  );
  expect(offlineWithSnap).toContain("0.9.4");
  expect(offlineWithSnap).not.toContain("Loading diagnostics…");
});

it("drives I27 interactions, polling lifecycle, detail=true refetch, 403 stop, and offline teardown", async () => {
  const emitted: Array<{ category: unknown; outcome: string }> = [];
  const profiler = {
    startInteraction(category: unknown) {
      return {
        request: () => ({}),
        resultCommitted(entry: { outcome?: string }) {
          emitted.push({ category, outcome: entry.outcome ?? "completed" });
        },
        end(outcome: string) {
          emitted.push({ category, outcome });
        },
      };
    },
    observeSpan: () => {},
  } as unknown as ShellProfiler;

  let nextTimerId = 1;
  const timers = new Map<number, () => void>();
  const timerDelays: number[] = [];
  const abortedSignals: boolean[] = [];
  const detailCalls: boolean[] = [];
  let pendingRead = deferred<DiagnosticsReadResult>();

  const controller = createDiagnosticsController({
    profiler,
    setTimer(cb, ms) {
      const id = nextTimerId++;
      timerDelays.push(ms);
      timers.set(id, () => {
        timers.delete(id);
        cb();
      });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer(id) {
      timers.delete(id as unknown as number);
    },
    readDiagnostics(detail = false, options) {
      detailCalls.push(detail);
      options?.signal?.addEventListener("abort", () => {
        abortedSignals.push(true);
      });
      pendingRead = deferred<DiagnosticsReadResult>();
      return pendingRead.promise;
    },
  });

  controller.open();
  expect(controller.getState().status.kind).toBe("loading");
  pendingRead.resolve({ kind: "ok", snapshot: fullSnapshot() });
  await Promise.resolve();
  await Promise.resolve();
  expect(controller.getState().status.kind).toBe("ready");
  expect(timers.size).toBe(1);
  expect(timerDelays).toEqual([1000]);

  controller.selectPane("storage");
  controller.toggleRow("table:operations");
  expect(controller.getState().selectedRow).toBe("table:operations");

  // Unfollowing pins selection across background poll ticks
  controller.setFollow(false);
  const pollCb = timers.values().next().value;
  expect(pollCb).toBeDefined();
  pollCb?.();
  pendingRead.resolve({ kind: "ok", snapshot: fullSnapshot() });
  await Promise.resolve();
  await Promise.resolve();
  expect(controller.getState().selectedRow).toBe("table:operations");

  controller.setFollow(true);
  expect(controller.getState().selectedRow).toBeNull();

  // Following auto-clears selection on background poll tick
  controller.toggleRow("table:operations");
  timers.values().next().value?.();
  pendingRead.resolve({ kind: "ok", snapshot: fullSnapshot() });
  await Promise.resolve();
  await Promise.resolve();
  expect(controller.getState().selectedRow).toBeNull();

  controller.pause();
  expect(timers.size).toBe(0);
  controller.resume();
  pendingRead.resolve({ kind: "ok", snapshot: fullSnapshot() });
  await Promise.resolve();
  await Promise.resolve();
  expect(timers.size).toBe(1);

  controller.setDetail(true);
  const previousPending = pendingRead;
  controller.setBlocked("Diagnostics is paused while reconnecting.");
  expect(timers.size).toBe(0);
  expect(abortedSignals.length).toBe(1);
  expect(controller.getState().status.kind).toBe("offline");
  previousPending.resolve({ kind: "stale" });
  await Promise.resolve();

  controller.setBlocked(undefined);
  pendingRead.resolve({
    kind: "forbidden",
    message: "Diagnostics requires an Owner session.",
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(controller.getState().status.kind).toBe("forbidden");
  expect(timers.size).toBe(0);

  // close() aborts in-flight read and clears timer
  controller.refresh();
  const inFlightBeforeClose = pendingRead;
  controller.close();
  expect(abortedSignals.length).toBe(2);
  inFlightBeforeClose.resolve({ kind: "stale" });
  await Promise.resolve();

  controller.dispose();

  const seenSubtypes = new Set(
    emitted.map(
      (entry) => (entry.category as { readonly subtype: string }).subtype,
    ),
  );
  for (const spec of Object.values(diagnosticsInteraction)) {
    expect(seenSubtypes.has(spec.subtype), spec.subtype).toBe(true);
  }
  expect(detailCalls).toEqual([false, false, false, false, true, true, true]);
});

it("suppresses duplicate Profile slugs, truncates and copies 40-char Version SHA, and enforces P3-4 compact rules", async () => {
  const versionSha = "0123456789abcdef0123456789abcdef01234567";
  const snap = {
    ...fullSnapshot(),
    runtime: { ...fullSnapshot().runtime, version: versionSha },
    profiles: [
      { id: "Personal" as never, name: "Personal" },
      { id: "work" as never, name: "Work" },
      { id: "team-ops" as never, name: "Operations" },
    ],
  } satisfies DiagnosticsSnapshot;

  const html = renderBody("overview", {
    kind: "ready",
    snapshot: snap,
    refreshing: false,
  });

  // P3-9 status: single-line monospace ellipsis truncation + Copy button on 40-char Version SHA.
  expect(html).toContain(
    `<span class="diagnostics-stat-truncate" title="${versionSha}">${versionSha}</span>`,
  );
  expect(html).toContain('aria-label="Copy Version"');

  // P3-9 status: duplicate slug suppressed when slug equals name (case-insensitive), distinct slug kept.
  expect(html).toContain(
    '<span class="diagnostics-row-title">Personal</span></span>',
  );
  expect(html).toContain(
    '<span class="diagnostics-row-title">Work</span></span>',
  );
  expect(html).toContain(
    '<span class="diagnostics-row-title">Operations</span><span class="diagnostics-row-sub">team-ops</span>',
  );

  // P3-4 Compact CSS (<480px) + UUID wrap protection.
  const css = await loadText("./diagnostics.css");
  const compactBlock = css.slice(css.indexOf("@media (max-width: 480px)"));
  expect(compactBlock).toContain("padding: 12px 14px;");
  expect(compactBlock).toContain("flex-wrap: nowrap;");
  expect(compactBlock).toContain("overflow-x: auto;");
  expect(compactBlock).toContain("scrollbar-width: none;");
  expect(compactBlock).toContain("grid-template-columns: minmax(0, 1fr);");
  expect(css).toContain("overflow-wrap: anywhere;");
  expect(css).not.toMatch(/--(?:warning|tint-warning|popover)/u);
  expect(css).toContain(".diagnostics-window");
  expect(css).toContain(".diagnostics-surface");
});

function fakeWindowSession(
  view: ReturnType<DesktopSession["getView"]>,
): DesktopSession {
  return {
    getView: () => view,
    subscribe: () => () => {},
    takeReceipt: () => undefined,
    restore: async () => {},
    close() {},
    retry() {},
    readDiagnostics: async () => ({
      kind: "ok" as const,
      snapshot: fullSnapshot(),
    }),
  } as never;
}

const fakeWindowBridge = {
  copyText: async () => {},
  diagnostics: {
    openWindow: async () => {},
    setAppearance() {},
    onAppearanceChanged: () => () => {},
    notifyAuthCleared: async () => {},
    onAuthCleared: () => () => {},
  },
} as never as DesktopBridge;

it("renders DiagnosticsSection with a dedicated window trigger when onOpenWindow is provided", () => {
  const windowTriggerHtml = renderToStaticMarkup(
    <DiagnosticsSection
      readDiagnostics={async () => ({ kind: "ok", snapshot: fullSnapshot() })}
      copyText={async () => {}}
      offline={false}
      reconnecting={false}
      signingOut={false}
      onOpenWindow={() => {}}
    />,
  );
  expect(windowTriggerHtml).toContain('class="diagnostics-open"');
  expect(windowTriggerHtml).toContain('type="button"');
  expect(windowTriggerHtml).not.toContain('role="dialog"');

  const fallbackHtml = renderToStaticMarkup(
    <DiagnosticsSection
      readDiagnostics={async () => ({ kind: "ok", snapshot: fullSnapshot() })}
      copyText={async () => {}}
      offline={false}
      reconnecting={false}
      signingOut={false}
    />,
  );
  expect(fallbackHtml).toContain('class="diagnostics-open"');
});

it("renders DiagnosticsSurface in window variant with SVG charts on Overview, Operations, and Latency panes", async () => {
  const controller = createDiagnosticsController({
    readDiagnostics: async () => ({
      kind: "ok",
      snapshot: fullSnapshot(),
    }),
  });
  try {
    controller.open();
    await controller.refresh();
    controller.pause();

    const actions: DiagnosticsBodyActions = {
      onSelectPane: controller.selectPane,
      onSelectRow: controller.toggleRow,
      onPause: controller.pause,
      onResume: controller.resume,
      onToggleFollow: controller.setFollow,
      onToggleDetail: controller.setDetail,
      onRefresh: controller.refresh,
    };

    const overviewHtml = renderToStaticMarkup(
      <DiagnosticsSurface
        variant="window"
        state={controller.getState()}
        profilerApi={fakeWindowSession({ kind: "signedOut" })}
        copyText={async () => {}}
        actions={actions}
      />,
    );
    expect(overviewHtml).toContain(
      'class="diagnostics-surface diagnostics-surface-window"',
    );
    expect(overviewHtml).toContain('class="diagnostics-charts-grid"');
    expect(overviewHtml).toContain("Request latency trend");
    expect(overviewHtml).toContain("Operation load");
    expect(overviewHtml).toContain('class="diagnostics-chart-svg"');
    expect(overviewHtml).not.toContain("NaN");

    controller.selectPane("operations");
    const operationsHtml = renderToStaticMarkup(
      <DiagnosticsSurface
        variant="window"
        state={controller.getState()}
        profilerApi={fakeWindowSession({ kind: "signedOut" })}
        copyText={async () => {}}
        actions={actions}
      />,
    );
    expect(operationsHtml).toContain("Operation load");
    expect(operationsHtml).not.toContain("Request latency trend");

    controller.selectPane("latency");
    const latencyHtml = renderToStaticMarkup(
      <DiagnosticsSurface
        variant="window"
        state={controller.getState()}
        profilerApi={fakeWindowSession({ kind: "signedOut" })}
        copyText={async () => {}}
        actions={actions}
      />,
    );
    expect(latencyHtml).toContain("Request latency trend");
    expect(latencyHtml).not.toContain("Operation load");
  } finally {
    controller.dispose();
  }
});

it("detects diagnostics window locations and renders DiagnosticsWindowApp across session states", () => {
  expect(
    isDiagnosticsWindowLocation({ hash: "#diagnostics", search: "" }),
  ).toBe(true);
  expect(
    isDiagnosticsWindowLocation({ hash: "", search: "?window=diagnostics" }),
  ).toBe(true);
  expect(isDiagnosticsWindowLocation({ hash: "#settings", search: "" })).toBe(
    false,
  );
  expect(
    isDiagnosticsWindowLocation({ hash: "", search: "?window=other" }),
  ).toBe(false);
  expect(isDiagnosticsWindowLocation(undefined)).toBe(false);

  const startingHtml = renderToStaticMarkup(
    <DiagnosticsWindowApp
      bridge={fakeWindowBridge}
      session={fakeWindowSession({ kind: "starting" })}
    />,
  );
  expect(startingHtml).toContain('class="diagnostics-window"');
  expect(startingHtml).toContain("Checking for a saved credential");

  const signedOutHtml = renderToStaticMarkup(
    <DiagnosticsWindowApp
      bridge={fakeWindowBridge}
      session={fakeWindowSession({
        kind: "signedOut",
        error: "Expired credential",
      })}
    />,
  );
  expect(signedOutHtml).toContain(
    "Sign in in the main Todo window to view Diagnostics.",
  );
  expect(signedOutHtml).toContain("Expired credential");
  expect(signedOutHtml).toContain("Check session");

  const unavailableHtml = renderToStaticMarkup(
    <DiagnosticsWindowApp
      bridge={fakeWindowBridge}
      session={fakeWindowSession({
        kind: "unavailable",
        hasCredential: true,
        error: "Server offline",
      } as never)}
    />,
  );
  expect(unavailableHtml).toContain("Server offline");
  expect(unavailableHtml).toContain("Retry connection");

  const choosingHtml = renderToStaticMarkup(
    <DiagnosticsWindowApp
      bridge={fakeWindowBridge}
      session={fakeWindowSession({
        kind: "choosing",
        profiles: [],
      } as never)}
    />,
  );
  expect(choosingHtml).toContain(
    'class="diagnostics-surface diagnostics-surface-window"',
  );
});

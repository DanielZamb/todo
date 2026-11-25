import { describe, expect, it, vi } from "@effect/vitest";
import {
  type RecordingCompare,
  type RecordingExport,
  type RecordingReceipt,
  type RecordingRunList,
  type RecordingShow,
  type RecordingStatus,
  recordingLimits,
  recordingRefusalRecovery,
} from "@todo/profiler";
import { Dialog } from "@ui-sdk/react/dialog";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  ProfilerOpResult,
  ProfilerRunId,
  ProfilerSessionApi,
} from "../session/session-profiler.ts";
import { formatDurationDeltaMs } from "./diagnostics-format.ts";
import {
  commitLayoutReceipts,
  recordingsInteraction,
} from "./diagnostics-interactions.ts";
import { RecordingsPane } from "./diagnostics-recordings-pane.tsx";
import {
  createRecordingsController,
  parseIncomingBatchJson,
} from "./diagnostics-recordings-state.ts";
import { DiagnosticsDialogBody } from "./diagnostics-view.tsx";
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

const runA = "00000000-0000-4000-8000-000000000001" as ProfilerRunId;
const runB = "00000000-0000-4000-8000-000000000002" as ProfilerRunId;
const batchA = "00000000-0000-4000-8000-000000000010" as ProfilerRunId;
const sourceId = `2026-11-24 12:00:00 ${"a".repeat(64)}`;

const sampleStatus: RecordingStatus = {
  bytes: 4096,
  queued_bytes: 0,
  batches: 2,
  loss: {
    dropped_batches: 0,
    dropped_events: 0,
    expired_events: 0,
    capacity_events: 0,
    storage_failures: 0,
    duplicate_batches: 0,
    admission_bytes: 256,
  },
  admission_bytes: 256,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeShow(id: ProfilerRunId = runA): RecordingShow {
  return {
    generated_at: "2026-11-24T12:00:00.000Z" as never,
    run: {
      run_id: id,
      build_id: "dev" as never,
      contract_id: "unknown" as never,
      app: "electron",
      engine: { version: "3.54.1", sourceId } as never,
      admission: {
        schema_version: 1,
        policy: "whole_batch",
        refused_batches: 0,
        unadmitted_events: 0,
        incomplete: false,
      },
    },
    summary: [
      {
        process_role: "electron.renderer",
        category: recordingsInteraction.export,
        mode: "full",
        input_kind: "pointer",
        workload: "warm",
        starts: 3,
        completed_samples: 3,
        by_outcome: {
          completed: 3,
          pending: 0,
          superseded: 0,
          refused: 0,
          conflicted: 0,
          failed: 0,
          cancelled: 0,
          unavailable: 0,
          crashed: 0,
          timed_out: 0,
          lost: 0,
        },
        p50_ms: 4.2,
        p90_ms: 7.5,
        p99_ms: 9.8,
        max_ms: 10.1,
        by_20_ms: 3,
        by_300_ms: 3,
        fraction_by_20_ms: 1,
        fraction_by_300_ms: 1,
        oldest_incomplete_ms: null,
        evidence: "complete",
      },
    ],
    omitted_groups: 0,
    clock_discontinuities: 0,
    sequence_gaps: 0,
    recovery_uncertain: false,
    unattributed_lost_starts: 0,
    status: sampleStatus,
  };
}

function makeRunList(nextCursor: number | null = 1): RecordingRunList {
  return {
    generated_at: "2026-11-24T12:00:00.000Z" as never,
    runs: [
      {
        run: makeShow(runA).run,
        events: 12,
        bytes: 4096,
        batches: 2,
      },
    ],
    next_cursor: nextCursor,
    status: sampleStatus,
  };
}

function makeExport(): RecordingExport {
  return {
    generated_at: "2026-11-24T12:00:00.000Z" as never,
    batches: [],
    next_cursor: 2,
    status: sampleStatus,
  };
}

function makeCompare(): RecordingCompare {
  return {
    generated_at: "2026-11-24T12:00:00.000Z" as never,
    before: makeShow(runA),
    after: makeShow(runB),
    comparable: true,
  };
}

function makeReceipt(dryRun: boolean): RecordingReceipt {
  return {
    generated_at: "2026-11-24T12:00:00.000Z" as never,
    accepted: true,
    durability: dryRun ? "validated" : "stored",
    duplicate: false,
    dry_run: dryRun,
    events: 0,
    admission: {
      schema_version: 1,
      policy: "whole_batch",
      refused_batches: 0,
      unadmitted_events: 0,
      incomplete: true,
    },
    status: sampleStatus,
  };
}

describe("parseIncomingBatchJson", () => {
  it("validates empty input, syntax, 128 KiB byte limit, and schema before ingest", () => {
    expect(parseIncomingBatchJson("   ").ok).toBe(false);
    expect(parseIncomingBatchJson("{not json").ok).toBe(false);

    const invalidEmptyEvents = JSON.stringify({
      schema_version: 1,
      batch_id: batchA,
      events: [],
      run: {
        run_id: runA,
        build_id: "dev",
        contract_id: "unknown",
        app: "electron",
      },
    });
    expect(parseIncomingBatchJson(invalidEmptyEvents).ok).toBe(false);

    const validIncomplete = JSON.stringify({
      schema_version: 1,
      batch_id: batchA,
      events: [],
      run: {
        run_id: batchA,
        build_id: "dev",
        contract_id: "unknown",
        app: "electron",
        admission: {
          schema_version: 1,
          policy: "whole_batch",
          refused_batches: 0,
          unadmitted_events: 0,
          incomplete: true,
        },
      },
    });
    expect(parseIncomingBatchJson(validIncomplete).ok).toBe(true);
    expect(
      parseIncomingBatchJson(
        " ".repeat(recordingLimits.batchBytes) + validIncomplete,
      ),
    ).toMatchObject({ ok: false });
  });
});

describe("createRecordingsController & I27 interactions", () => {
  it("emits I27 exportRecording & compareRecordings with layout commit, handles overlaps, and cleans up on dispose", async () => {
    const timeline: string[] = [];
    const profiler = {
      startInteraction(category: { readonly subtype: string }) {
        return {
          request: () => ({}),
          resultCommitted(entry: { outcome?: string }) {
            timeline.push(`commit:${category.subtype}:${entry.outcome}`);
          },
          end(outcome: string) {
            timeline.push(`end:${category.subtype}:${outcome}`);
          },
        };
      },
      observeSpan: () => {},
    } as unknown as ShellProfiler;

    let pendingExport = deferred<ProfilerOpResult<RecordingExport>>();
    let pendingCompare = deferred<ProfilerOpResult<RecordingCompare>>();
    let listCalls = 0;

    const api: ProfilerSessionApi = {
      listProfilerRuns: vi.fn(async () => {
        listCalls++;
        return {
          kind: "ok" as const,
          value: makeRunList(listCalls === 1 ? 1 : null),
        };
      }),
      showProfilerRun: vi.fn(async () => ({
        kind: "conflict" as const,
        reason: "admission_batch_conflict" as const,
        message: "Batch conflict",
        recovery: recordingRefusalRecovery,
      })),
      exportProfilerRun: vi.fn(() => {
        pendingExport = deferred<ProfilerOpResult<RecordingExport>>();
        return pendingExport.promise;
      }),
      compareProfilerRuns: vi.fn(() => {
        pendingCompare = deferred<ProfilerOpResult<RecordingCompare>>();
        return pendingCompare.promise;
      }),
      ingestProfilerBatch: vi.fn(async (_batch, opts) => ({
        kind: "ok" as const,
        value: makeReceipt(Boolean(opts?.dryRun)),
      })),
    };

    const copyText = vi.fn(async () => {});
    const ctrl = createRecordingsController({
      profilerApi: api,
      profiler,
      copyText,
    });

    await ctrl.loadRuns();
    await ctrl.loadRuns(1);
    expect(ctrl.getState().runs).toMatchObject({
      status: "ready",
      runs: [expect.anything(), expect.anything()],
      nextCursor: null,
    });

    await ctrl.showRun(runA);
    expect(ctrl.getState().show).toMatchObject({
      status: "error",
      recovery: recordingRefusalRecovery,
    });

    // Overlapping export supersedes the earlier interaction
    const export1 = ctrl.exportRun(runA);
    const firstExportDeferred = pendingExport;
    const export2 = ctrl.exportRun(runA, 0);
    firstExportDeferred.resolve({ kind: "stale" });
    pendingExport.resolve({ kind: "ok", value: makeExport() });
    await Promise.all([export1, export2]);

    const receipts = ctrl.takeReceipts();
    expect(receipts).toHaveLength(1);
    commitLayoutReceipts(
      {
        getBoundingClientRect: () => {
          timeline.push("measure");
          return {};
        },
      },
      receipts,
    );
    expect(timeline).toEqual([
      "end:exportRecording:superseded",
      "measure",
      "commit:exportRecording:completed",
      "end:exportRecording:completed",
    ]);

    await ctrl.copyExport();
    expect(copyText).toHaveBeenCalledTimes(1);
    expect(ctrl.getState().exportState).toMatchObject({ copied: true });

    // Invalid UUIDs fail compare cleanly and record failed receipt
    await ctrl.compareRuns("bad", runB);
    expect(ctrl.getState().compare.status).toBe("error");
    commitLayoutReceipts(
      { getBoundingClientRect: () => ({}) },
      ctrl.takeReceipts(),
    );
    expect(timeline.at(-1)).toBe("end:compareRecordings:failed");

    // Overlapping compare + unconsumed receipt cleanup on dispose
    timeline.length = 0;
    const cmp1 = ctrl.compareRuns(runA, runB);
    const firstCmpDeferred = pendingCompare;
    const cmp2 = ctrl.compareRuns(runA, runB);
    firstCmpDeferred.resolve({ kind: "stale" });
    pendingCompare.resolve({ kind: "ok", value: makeCompare() });
    await Promise.all([cmp1, cmp2]);
    ctrl.dispose();
    expect(timeline).toEqual([
      "end:compareRecordings:superseded",
      "end:compareRecordings:superseded",
    ]);
  });

  it("validates dryRun flag on ingest and refreshes runs after live ingest", async () => {
    const ingestSpy = vi.fn(
      async (_batch, opts?: { readonly dryRun?: boolean }) => ({
        kind: "ok" as const,
        value: makeReceipt(Boolean(opts?.dryRun)),
      }),
    );
    const listSpy = vi.fn(async () => ({
      kind: "ok" as const,
      value: makeRunList(null),
    }));
    const api: ProfilerSessionApi = {
      listProfilerRuns: listSpy,
      showProfilerRun: vi.fn(),
      exportProfilerRun: vi.fn(),
      compareProfilerRuns: vi.fn(),
      ingestProfilerBatch: ingestSpy,
    };
    const ctrl = createRecordingsController({ profilerApi: api });
    ctrl.setIngestDraft(
      JSON.stringify({
        schema_version: 1,
        batch_id: batchA,
        events: [],
        run: {
          run_id: runA,
          build_id: "dev",
          contract_id: "unknown",
          app: "electron",
          admission: {
            schema_version: 1,
            policy: "whole_batch",
            refused_batches: 0,
            unadmitted_events: 0,
            incomplete: true,
          },
        },
      }),
    );

    await ctrl.ingestBatch(true);
    expect(ingestSpy).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ dryRun: true }),
    );
    expect(listSpy).toHaveBeenCalledTimes(0);

    await ctrl.ingestBatch(false);
    expect(ingestSpy).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ dryRun: false }),
    );
    expect(listSpy).toHaveBeenCalledTimes(1);
    ctrl.dispose();
  });

  it("ignores rejected copyText and does not stamp copied onto a newer export", async () => {
    const failingCtrl = createRecordingsController({
      profilerApi: {
        listProfilerRuns: vi.fn(),
        showProfilerRun: vi.fn(),
        exportProfilerRun: vi.fn(),
        compareProfilerRuns: vi.fn(),
        ingestProfilerBatch: vi.fn(),
      },
      copyText: async () => {
        throw new Error("clipboard denied");
      },
      initialState: {
        exportState: {
          status: "ready",
          runId: runA,
          data: makeExport(),
          jsonText: '{"export":1}',
        },
      },
    });
    await failingCtrl.copyExport();
    expect(failingCtrl.getState().exportState).toMatchObject({
      status: "ready",
      jsonText: '{"export":1}',
    });
    expect(
      (failingCtrl.getState().exportState as { copied?: boolean }).copied,
    ).toBeUndefined();
    failingCtrl.dispose();

    const copyGate = deferred<void>();
    const exportCalls: number[] = [];
    const staleCtrl = createRecordingsController({
      profilerApi: {
        listProfilerRuns: vi.fn(),
        showProfilerRun: vi.fn(),
        exportProfilerRun: vi.fn(async () => {
          const n = exportCalls.length + 1;
          exportCalls.push(n);
          return {
            kind: "ok" as const,
            value: { ...makeExport(), next_cursor: n + 10 },
          };
        }),
        compareProfilerRuns: vi.fn(),
        ingestProfilerBatch: vi.fn(),
      },
      copyText: () => copyGate.promise,
      initialState: {
        exportState: {
          status: "ready",
          runId: runA,
          data: makeExport(),
          jsonText: '{"export":1}',
        },
      },
    });
    const copying = staleCtrl.copyExport();
    await staleCtrl.exportRun(runA, 1);
    copyGate.resolve();
    await copying;
    expect(staleCtrl.getState().exportState).toMatchObject({
      status: "ready",
    });
    expect(
      (staleCtrl.getState().exportState as { copied?: boolean }).copied,
    ).toBeUndefined();
    staleCtrl.dispose();
  });
});

describe("RecordingsPane & DiagnosticsDialogBody SSR", () => {
  it("renders Recordings tab inside DiagnosticsDialogBody, after-only compare rows, and all Recordings panels", () => {
    const fakeApi: ProfilerSessionApi = {
      listProfilerRuns: async () => ({ kind: "stale" }),
      showProfilerRun: async () => ({ kind: "stale" }),
      exportProfilerRun: async () => ({ kind: "stale" }),
      compareProfilerRuns: async () => ({ kind: "stale" }),
      ingestProfilerBatch: async () => ({ kind: "stale" }),
    };

    const baseCompare = makeCompare();
    const templateRow = baseCompare.after.summary[0];
    if (!templateRow) throw new Error("expected sample summary row");
    const afterOnlyRow = {
      ...templateRow,
      category: recordingsInteraction.compare,
    };

    const html = renderToStaticMarkup(
      <RecordingsPane
        profilerApi={fakeApi}
        copyText={async () => {}}
        active
        blockedReason="Profiler recordings are paused while offline."
        initialState={{
          runs: {
            status: "ready",
            runs: makeRunList(1).runs,
            nextCursor: 1,
            recorderStatus: sampleStatus,
          },
          show: { status: "ready", show: makeShow(runA) },
          exportState: {
            status: "ready",
            runId: runA,
            data: makeExport(),
            jsonText: '{"ok":true}',
          },
          compare: {
            status: "ready",
            compare: {
              ...baseCompare,
              after: {
                ...baseCompare.after,
                summary: [...baseCompare.after.summary, afterOnlyRow],
              },
            },
          },
          ingest: {
            status: "error",
            message: "Recording batch conflicts.",
            recovery: recordingRefusalRecovery,
          },
        }}
      />,
    );

    expect(html).toContain('data-testid="recordings-pane"');
    expect(html).toContain('data-testid="recordings-blocked"');
    expect(html).toContain(`data-testid="recordings-run-${runA}"`);
    expect(html).toContain("exportRecording");
    expect(html).toContain("I27 compareRecordings");
    expect(html).toContain("<td>—</td>");
    expect(html).toContain('data-testid="recordings-export-json"');
    expect(html).toContain('data-testid="recordings-export-copy"');
    expect(html).toContain('data-testid="recordings-compare-ready"');
    expect(html).toContain(recordingRefusalRecovery);

    const dialogHtml = renderToStaticMarkup(
      <Dialog open>
        <DiagnosticsDialogBody
          state={{
            open: true,
            pane: "recordings",
            selectedRow: null,
            paused: false,
            following: true,
            detail: false,
            status: {
              kind: "ready",
              snapshot: {
                generated_at: "2026-11-24T12:00:00.000Z" as never,
                poll_interval_ms: 1000,
                runtime: {
                  version: "0.9.4",
                  started_at: "2026-11-24T10:00:00.000Z" as never,
                  uptime_seconds: 7200,
                  memory_bytes: 1024,
                },
                profiles: [],
                deleted_profiles: [],
                storage: {
                  database_bytes: 1024,
                  wal_bytes: 0,
                  snapshot_bytes: 0,
                  external_id_tasks: 0,
                  attachments: 0,
                  attachment_store_bytes: 0,
                  last_snapshot: null,
                  restore_generation: "G",
                  journal_pending: false,
                  tables: [],
                  entities: [],
                },
                operations: {
                  total: 0,
                  committed: 0,
                  rejected: 0,
                  window_seconds: 60,
                  per_second: 0,
                  samples: [],
                  recent: [],
                },
                clients: [],
                credentials: [],
                errors: [],
                latency: {
                  window_seconds: 300,
                  capacity: 2048,
                  routes: [],
                  samples: [],
                },
                scheduler: {
                  next_wake_at: null,
                  pending_reminders: 0,
                  last_reminder_fired: null,
                },
                omitted: {},
              },
              refreshing: false,
            },
          }}
          profilerApi={fakeApi}
          actions={{
            onSelectPane: () => {},
            onSelectRow: () => {},
            onPause: () => {},
            onResume: () => {},
            onToggleFollow: () => {},
            onToggleDetail: () => {},
            onRefresh: () => {},
          }}
        />
      </Dialog>,
    );
    expect(dialogHtml).toContain("Recordings");
    expect(dialogHtml).toContain('data-testid="recordings-pane"');
  });

  it("renders P3-9 singular '1 batch', color-coded Compare deltas + proportional bars, Contract truncation + Copy, and compact scrollable run list", async () => {
    expect(formatDurationDeltaMs(-5.2)).toBe("-5.2 ms");
    expect(formatDurationDeltaMs(-150)).toBe("-150 ms");
    expect(formatDurationDeltaMs(6.4)).toBe("+6.4 ms");
    expect(formatDurationDeltaMs(0)).toBe("0.00 ms");
    expect(formatDurationDeltaMs(null)).toBe("—");

    const fakeApi: ProfilerSessionApi = {
      listProfilerRuns: async () => ({ kind: "stale" }),
      showProfilerRun: async () => ({ kind: "stale" }),
      exportProfilerRun: async () => ({ kind: "stale" }),
      compareProfilerRuns: async () => ({ kind: "stale" }),
      ingestProfilerBatch: async () => ({ kind: "stale" }),
    };

    const contractHash = "abcdef0123456789abcdef0123456789abcdef01";
    const baseShow = makeShow(runA);
    const firstRow = baseShow.summary[0];
    if (!firstRow) throw new Error("expected sample summary row");

    const singleBatchRun = {
      ...makeRunList(null).runs[0],
      events: 1,
      batches: 1,
    } as NonNullable<RecordingRunList["runs"][number]>;

    const html = renderToStaticMarkup(
      <RecordingsPane
        profilerApi={fakeApi}
        active
        initialState={{
          runs: {
            status: "ready",
            runs: [singleBatchRun],
            nextCursor: null,
            recorderStatus: sampleStatus,
          },
          show: {
            status: "ready",
            show: {
              ...baseShow,
              run: { ...baseShow.run, contract_id: contractHash as never },
            },
          },
          compare: {
            status: "ready",
            compare: {
              generated_at: "2026-11-24T12:00:00.000Z" as never,
              before: {
                ...baseShow,
                summary: [
                  { ...firstRow, p99_ms: 10 },
                  {
                    ...firstRow,
                    category: recordingsInteraction.compare,
                    p99_ms: 4,
                  },
                ],
              },
              after: {
                ...makeShow(runB),
                summary: [
                  { ...firstRow, p99_ms: 5.2 },
                  {
                    ...firstRow,
                    category: recordingsInteraction.compare,
                    p99_ms: 10.2,
                  },
                ],
              },
              comparable: true,
            },
          },
        }}
      />,
    );

    // P3-9 recordings: singular "1 batch" / "1 event" instead of "1 batches".
    expect(html).toContain("1 event · 4.0 KiB · 1 batch · complete");
    expect(html).not.toContain("1 batches");
    expect(html).toContain(
      'class="diagnostics-rows diagnostics-recordings-run-list"',
    );

    // P3-9 status/Run summary: Contract hash truncated on single line with Copy button.
    expect(html).toContain(
      `<span class="diagnostics-stat-truncate" title="${contractHash}">${contractHash}</span>`,
    );
    expect(html).toContain('aria-label="Copy Contract"');

    // P3-9 compare: color-coded delta badges (<0 improved, >0 regressed) + proportional B/A bars.
    expect(html).toContain(
      '<span class="diagnostics-compare-delta" data-delta="improved">-4.8 ms</span>',
    );
    expect(html).toContain(
      '<span class="diagnostics-compare-delta" data-delta="regressed">+6.2 ms</span>',
    );
    expect(html).toContain(
      '<span class="diagnostics-compare-bar-fill" data-series="before" style="width:98%"></span>',
    );
    expect(html).toContain(
      '<span class="diagnostics-compare-bar-fill" data-series="after" data-delta="improved" style="width:51%"></span>',
    );
    expect(html).toContain(
      '<span class="diagnostics-compare-bar-fill" data-series="after" data-delta="regressed" style="width:100%"></span>',
    );

    const css = await loadText("./diagnostics-recordings.css");
    expect(css).toContain(".diagnostics-recordings-run-list");
    expect(css).toContain("max-block-size: 220px;");
    expect(css).toContain('.diagnostics-compare-delta[data-delta="improved"]');
    expect(css).toContain("color: var(--primary);");
    expect(css).toContain("color: var(--link);");
    expect(css).toContain("color: var(--destructive);");
    expect(css).toContain("grid-template-columns: minmax(0, 1fr);");
    expect(css).not.toMatch(/--(?:warning|tint-warning|popover)/u);
  });
});

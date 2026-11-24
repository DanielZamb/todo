import {
  DiagnosticRunId,
  IncomingRecordingBatch,
  type RecordingCompare,
  type RecordingExport,
  type RecordingReceipt,
  type RecordingRunItem,
  type RecordingShow,
  type RecordingStatus,
  recordingLimits,
} from "@todo/profiler";
import type {
  ProfilerOpResult,
  ProfilerRunId,
  ProfilerSessionApi,
} from "../session/session-profiler.ts";
import {
  type LayoutReceipt,
  startRecordingsInteraction,
} from "./diagnostics-interactions.ts";
import type { ShellInteraction, ShellProfiler } from "./interaction.ts";

export type RunsChannelState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly runs: readonly RecordingRunItem[] }
  | {
      readonly status: "ready";
      readonly runs: readonly RecordingRunItem[];
      readonly nextCursor: number | null;
      readonly recorderStatus: RecordingStatus;
      readonly loadingMore?: boolean;
      readonly error?: string;
    }
  | {
      readonly status: "error";
      readonly runs: readonly RecordingRunItem[];
      readonly message: string;
      readonly forbidden?: boolean;
    };

export type ShowChannelState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly runId: ProfilerRunId }
  | { readonly status: "ready"; readonly show: RecordingShow }
  | {
      readonly status: "error";
      readonly runId: ProfilerRunId;
      readonly message: string;
      readonly recovery?: string;
    };

export type ExportChannelState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly runId: ProfilerRunId }
  | {
      readonly status: "ready";
      readonly runId: ProfilerRunId;
      readonly data: RecordingExport;
      readonly jsonText: string;
      readonly copied?: boolean;
    }
  | {
      readonly status: "error";
      readonly runId: ProfilerRunId;
      readonly message: string;
    };

export type CompareChannelState =
  | { readonly status: "idle" }
  | {
      readonly status: "loading";
      readonly before: string;
      readonly after: string;
    }
  | { readonly status: "ready"; readonly compare: RecordingCompare }
  | {
      readonly status: "error";
      readonly message: string;
      readonly recovery?: string;
    };

export type IngestChannelState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly dryRun: boolean }
  | { readonly status: "ready"; readonly receipt: RecordingReceipt }
  | {
      readonly status: "error";
      readonly message: string;
      readonly recovery?: string;
    };

export type RecordingsViewState = {
  readonly blockedReason?: string;
  readonly runs: RunsChannelState;
  readonly show: ShowChannelState;
  readonly exportState: ExportChannelState;
  readonly compareBefore: string;
  readonly compareAfter: string;
  readonly compare: CompareChannelState;
  readonly ingestDraft: string;
  readonly ingest: IngestChannelState;
};

export type ParsedIncomingBatch =
  | {
      readonly ok: true;
      readonly batch: IncomingRecordingBatch;
      readonly bytes: number;
    }
  | { readonly ok: false; readonly message: string };

export function parseDiagnosticRunId(raw: string): ProfilerRunId | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    return DiagnosticRunId.make(trimmed as ProfilerRunId);
  } catch {
    return undefined;
  }
}

export function parseIncomingBatchJson(raw: string): ParsedIncomingBatch {
  if (!raw.trim()) {
    return {
      ok: false,
      message: "Paste an IncomingRecordingBatch JSON object.",
    };
  }
  const bytes = new TextEncoder().encode(raw).byteLength;
  if (bytes > recordingLimits.batchBytes) {
    return {
      ok: false,
      message: `Recording batch exceeds the ${recordingLimits.batchBytes} byte (128 KiB) limit (${bytes} bytes).`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, message: "Invalid JSON syntax." };
  }
  try {
    const batch = (
      IncomingRecordingBatch.make as (input: unknown) => IncomingRecordingBatch
    )(parsed);
    return { ok: true, batch, bytes };
  } catch {
    return {
      ok: false,
      message: "JSON does not match the IncomingRecordingBatch schema.",
    };
  }
}

export function formatProfilerFailure(
  result: Exclude<ProfilerOpResult<unknown>, { readonly kind: "ok" | "stale" }>,
): {
  readonly message: string;
  readonly recovery?: string;
  readonly forbidden?: boolean;
} {
  switch (result.kind) {
    case "forbidden":
      return { message: result.message, forbidden: true };
    case "conflict":
      return {
        message: result.message,
        ...(result.recovery ? { recovery: result.recovery } : {}),
      };
    case "unauthorized":
    case "not_found":
    case "bad_request":
    case "payload_too_large":
    case "service_unavailable":
    case "unavailable":
    case "error":
      return { message: result.message };
  }
}

export type RecordingsControllerDeps = {
  readonly profilerApi: ProfilerSessionApi;
  readonly profiler?: ShellProfiler | undefined;
  readonly copyText?: ((value: string) => Promise<void>) | undefined;
  readonly initialState?: Partial<RecordingsViewState>;
};

export function createRecordingsController({
  profilerApi,
  profiler,
  copyText,
  initialState,
}: RecordingsControllerDeps) {
  let state: RecordingsViewState = {
    runs: { status: "idle" },
    show: { status: "idle" },
    exportState: { status: "idle" },
    compareBefore: "",
    compareAfter: "",
    compare: { status: "idle" },
    ingestDraft: "",
    ingest: { status: "idle" },
    ...initialState,
  };

  const listeners = new Set<() => void>();
  let pendingReceipts: LayoutReceipt[] = [];
  let disposed = false;

  const gens = { runs: 0, show: 0, export: 0, compare: 0, ingest: 0 };
  const aborts: Partial<
    Record<"runs" | "show" | "export" | "compare" | "ingest", AbortController>
  > = {};
  let activeExportInteraction: ShellInteraction | undefined;
  let activeCompareInteraction: ShellInteraction | undefined;

  function emit() {
    for (const listener of listeners) listener();
  }

  function update(patch: Partial<RecordingsViewState>) {
    state = { ...state, ...patch };
    emit();
  }

  function supersedeReceipts() {
    if (pendingReceipts.length === 0) return;
    const old = pendingReceipts;
    pendingReceipts = [];
    for (const r of old) r.interaction.end("superseded");
  }

  function startChannel(
    channel: "runs" | "show" | "export" | "compare" | "ingest",
  ) {
    gens[channel]++;
    aborts[channel]?.abort();
    const ac = new AbortController();
    aborts[channel] = ac;
    return { gen: gens[channel], signal: ac.signal };
  }

  function supersedeExport(
    target: ShellInteraction | undefined = activeExportInteraction,
  ) {
    if (!target || activeExportInteraction !== target) return;
    activeExportInteraction = undefined;
    target.end("superseded");
  }

  function supersedeCompare(
    target: ShellInteraction | undefined = activeCompareInteraction,
  ) {
    if (!target || activeCompareInteraction !== target) return;
    activeCompareInteraction = undefined;
    target.end("superseded");
  }

  function abortAll() {
    for (const key of [
      "runs",
      "show",
      "export",
      "compare",
      "ingest",
    ] as const) {
      gens[key]++;
      aborts[key]?.abort();
      delete aborts[key];
    }
    supersedeExport();
    supersedeCompare();
    supersedeReceipts();
  }

  function runsList(): readonly RecordingRunItem[] {
    return state.runs.status === "idle" ? [] : state.runs.runs;
  }

  async function loadRuns(cursor?: number) {
    if (disposed || state.blockedReason) return;
    const { gen, signal } = startChannel("runs");
    const existing = state.runs;
    const append = cursor !== undefined && existing.status === "ready";
    if (append) {
      update({
        runs: { ...existing, loadingMore: true },
      });
    } else {
      update({
        runs: { status: "loading", runs: runsList() },
      });
    }
    const result = await profilerApi.listProfilerRuns(
      cursor === undefined ? { signal } : { cursor, signal },
    );
    if (disposed || gen !== gens.runs || signal.aborted) return;
    if (result.kind === "stale") {
      if (state.runs.status === "loading") {
        update({ runs: { status: "idle" } });
      } else if (state.runs.status === "ready") {
        update({ runs: { ...state.runs, loadingMore: false } });
      }
      return;
    }
    if (result.kind === "ok") {
      const merged = append
        ? [...existing.runs, ...result.value.runs]
        : result.value.runs;
      update({
        runs: {
          status: "ready",
          runs: merged,
          nextCursor: result.value.next_cursor,
          recorderStatus: result.value.status,
        },
      });
      return;
    }
    const fail = formatProfilerFailure(result);
    if (append) {
      update({
        runs: { ...existing, loadingMore: false, error: fail.message },
      });
      return;
    }
    update({
      runs: {
        status: "error",
        runs: runsList(),
        message: fail.message,
        ...(fail.forbidden ? { forbidden: true } : {}),
      },
    });
  }

  async function showRun(runId: ProfilerRunId) {
    if (disposed || state.blockedReason) return;
    const { gen, signal } = startChannel("show");
    update({ show: { status: "loading", runId } });
    const result = await profilerApi.showProfilerRun(runId, { signal });
    if (disposed || gen !== gens.show || signal.aborted) return;
    if (result.kind === "stale") {
      update({ show: { status: "idle" } });
      return;
    }
    if (result.kind === "ok") {
      update({ show: { status: "ready", show: result.value } });
      return;
    }
    const fail = formatProfilerFailure(result);
    update({
      show: {
        status: "error",
        runId,
        message: fail.message,
        ...(fail.recovery ? { recovery: fail.recovery } : {}),
      },
    });
  }

  async function exportRun(
    runId: ProfilerRunId,
    cursor?: number,
    event?: Event,
  ) {
    if (disposed || state.blockedReason) return;
    supersedeExport();
    const interaction = startRecordingsInteraction(profiler, "export", event);
    activeExportInteraction = interaction;
    const { gen, signal } = startChannel("export");
    update({ exportState: { status: "loading", runId } });
    const result = await profilerApi.exportProfilerRun(runId, {
      ...(interaction ? interaction.request(signal) : {}),
      signal,
      ...(cursor === undefined ? {} : { cursor }),
    });
    const stale = disposed || gen !== gens.export || signal.aborted;
    if (stale || result.kind === "stale") {
      supersedeExport(interaction);
      if (
        !disposed &&
        gen === gens.export &&
        state.exportState.status === "loading"
      ) {
        update({ exportState: { status: "idle" } });
      }
      return;
    }
    if (activeExportInteraction === interaction) {
      activeExportInteraction = undefined;
    }
    if (result.kind === "ok") {
      if (interaction) {
        pendingReceipts.push({ interaction, outcome: "completed" });
      }
      update({
        exportState: {
          status: "ready",
          runId,
          data: result.value,
          jsonText: JSON.stringify(result.value, null, 2),
        },
      });
      return;
    }
    const fail = formatProfilerFailure(result);
    if (interaction) {
      pendingReceipts.push({ interaction, outcome: "failed" });
    }
    update({
      exportState: { status: "error", runId, message: fail.message },
    });
  }

  async function copyExport() {
    if (!copyText || state.exportState.status !== "ready") return;
    const text = state.exportState.jsonText;
    await copyText(text);
    if (!disposed && state.exportState.status === "ready") {
      update({ exportState: { ...state.exportState, copied: true } });
    }
  }

  async function compareRuns(
    beforeRaw = state.compareBefore,
    afterRaw = state.compareAfter,
    event?: Event,
  ) {
    if (disposed || state.blockedReason) return;
    supersedeCompare();
    const interaction = startRecordingsInteraction(profiler, "compare", event);
    const beforeId = parseDiagnosticRunId(beforeRaw);
    const afterId = parseDiagnosticRunId(afterRaw);
    if (!beforeId || !afterId) {
      if (interaction) {
        pendingReceipts.push({ interaction, outcome: "failed" });
      }
      update({
        compare: {
          status: "error",
          message: "Enter two valid DiagnosticRunId UUIDs to compare.",
        },
      });
      return;
    }
    activeCompareInteraction = interaction;
    const { gen, signal } = startChannel("compare");
    update({
      compare: { status: "loading", before: beforeId, after: afterId },
    });
    const result = await profilerApi.compareProfilerRuns(beforeId, afterId, {
      ...(interaction ? interaction.request(signal) : {}),
      signal,
    });
    const stale = disposed || gen !== gens.compare || signal.aborted;
    if (stale || result.kind === "stale") {
      supersedeCompare(interaction);
      if (
        !disposed &&
        gen === gens.compare &&
        state.compare.status === "loading"
      ) {
        update({ compare: { status: "idle" } });
      }
      return;
    }
    if (activeCompareInteraction === interaction) {
      activeCompareInteraction = undefined;
    }
    if (result.kind === "ok") {
      if (interaction) {
        pendingReceipts.push({ interaction, outcome: "completed" });
      }
      update({ compare: { status: "ready", compare: result.value } });
      return;
    }
    const fail = formatProfilerFailure(result);
    if (interaction) {
      pendingReceipts.push({ interaction, outcome: "failed" });
    }
    update({
      compare: {
        status: "error",
        message: fail.message,
        ...(fail.recovery ? { recovery: fail.recovery } : {}),
      },
    });
  }

  async function ingestBatch(dryRun: boolean) {
    if (disposed || state.blockedReason) return;
    const parsed = parseIncomingBatchJson(state.ingestDraft);
    if (!parsed.ok) {
      update({ ingest: { status: "error", message: parsed.message } });
      return;
    }
    const { gen, signal } = startChannel("ingest");
    update({ ingest: { status: "loading", dryRun } });
    const result = await profilerApi.ingestProfilerBatch(parsed.batch, {
      dryRun,
      signal,
    });
    if (disposed || gen !== gens.ingest || signal.aborted) return;
    if (result.kind === "stale") {
      update({ ingest: { status: "idle" } });
      return;
    }
    if (result.kind === "ok") {
      update({ ingest: { status: "ready", receipt: result.value } });
      if (!dryRun) void loadRuns();
      return;
    }
    const fail = formatProfilerFailure(result);
    update({
      ingest: {
        status: "error",
        message: fail.message,
        ...(fail.recovery ? { recovery: fail.recovery } : {}),
      },
    });
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    takeReceipts(_state?: RecordingsViewState): readonly LayoutReceipt[] {
      if (pendingReceipts.length === 0) return [];
      const taken = pendingReceipts;
      pendingReceipts = [];
      return taken;
    },
    setBlocked(blockedReason: string | undefined) {
      if (state.blockedReason === blockedReason) return;
      if (blockedReason !== undefined) {
        abortAll();
        update({
          blockedReason,
          runs:
            state.runs.status === "loading"
              ? { status: "idle" }
              : state.runs.status === "ready"
                ? { ...state.runs, loadingMore: false }
                : state.runs,
          show:
            state.show.status === "loading" ? { status: "idle" } : state.show,
          exportState:
            state.exportState.status === "loading"
              ? { status: "idle" }
              : state.exportState,
          compare:
            state.compare.status === "loading"
              ? { status: "idle" }
              : state.compare,
          ingest:
            state.ingest.status === "loading"
              ? { status: "idle" }
              : state.ingest,
        });
        return;
      }
      update({ blockedReason: undefined });
    },
    setCompareBefore(compareBefore: string) {
      update({ compareBefore });
    },
    setCompareAfter(compareAfter: string) {
      update({ compareAfter });
    },
    setIngestDraft(ingestDraft: string) {
      update({ ingestDraft });
    },
    loadRuns,
    showRun,
    exportRun,
    copyExport,
    compareRuns,
    ingestBatch,
    dispose() {
      disposed = true;
      abortAll();
      listeners.clear();
    },
  };
}

export type RecordingsController = ReturnType<
  typeof createRecordingsController
>;

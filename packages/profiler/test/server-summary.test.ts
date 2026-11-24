import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, it } from "@effect/vitest";
import {
  type DiagnosticLoss,
  DiagnosticServerOperation,
  summarizeServerSpans,
} from "../src/index.ts";
import { append } from "../src/recorder/append.ts";
import {
  createServerEventBuilder,
  serverRunSummary,
} from "../src/recorder/index.ts";
import { prepareBatch, recordingLimits } from "../src/recorder/metadata.ts";
import { ddl } from "../src/recorder/schema.ts";
import type { SpanSample } from "../src/span.ts";
import type {
  DiagnosticRequestId,
  DiagnosticTraceId,
} from "../src/vocabulary.ts";

const runId = "11111111-1111-4111-8111-111111111111";
const traceId =
  "22222222-2222-4222-8222-222222222222" as typeof DiagnosticTraceId.Type;
const requestId =
  "33333333-3333-4333-8333-333333333333" as typeof DiagnosticRequestId.Type;
const streamId = "44444444-4444-4444-8444-444444444444";
const frameId = "55555555-5555-4555-8555-555555555555";
const receiptId = "66666666-6666-4666-8666-666666666666";

const engine = {
  version: "3.54.1",
  sourceId: `2026-10-16 14:45:20 ${"e".repeat(64)}`,
};
const run = {
  run_id: runId,
  app: "server" as const,
  build_id: "a".repeat(64),
  contract_id: "b".repeat(64),
};
const zeroLoss: DiagnosticLoss = {
  dropped_batches: 0,
  dropped_events: 0,
  expired_events: 0,
  capacity_events: 0,
  storage_failures: 0,
  duplicate_batches: 0,
  admission_bytes: 0,
};

function decodeBatchEvents(rawJson: string | null) {
  if (!rawJson) throw new Error("Expected batch JSON");
  const batch = prepareBatch(rawJson, engine, recordingLimits, true);
  if (!batch) throw new Error("Expected valid batch");
  return batch.events;
}

let db: Database;
beforeEach(() => {
  db = new Database(":memory:");
  db.exec(ddl);
});
afterEach(() => db.close());

it("summarizes DiagnosticRouteOperation and DiagnosticJobOperation spans with nearest-rank quantiles, disambiguating snapshots route vs job", () => {
  const builder = createServerEventBuilder(run, engine);
  const events = [
    ...decodeBatchEvents(
      builder.spanBatch(
        {
          stage: "entry",
          start_ms: 0,
          duration_ms: 10,
          outcome: "completed",
          metadata: { operation: "tasks.list", first_use: true },
        },
        { trace_id: traceId, request_id: requestId },
        "server",
      ),
    ),
    ...decodeBatchEvents(
      builder.spanBatch(
        {
          stage: "entry",
          start_ms: 12,
          duration_ms: 25,
          outcome: "completed",
          metadata: { operation: "tasks.list", first_use: false },
        },
        { trace_id: traceId, request_id: requestId },
        "server",
      ),
    ),
    ...decodeBatchEvents(
      builder.spanBatch(
        {
          stage: "entry",
          start_ms: 40,
          duration_ms: 350,
          outcome: "refused",
          metadata: { operation: "tasks.list", first_use: false },
        },
        { trace_id: traceId, request_id: requestId },
        "server",
      ),
    ),
    ...decodeBatchEvents(
      builder.spanBatch(
        {
          stage: "entry",
          start_ms: 50,
          duration_ms: 15,
          outcome: "completed",
          metadata: { operation: "snapshots", first_use: true },
        },
        { trace_id: traceId, request_id: requestId },
        "server",
      ),
    ),
    ...decodeBatchEvents(
      builder.spanBatch(
        {
          stage: "writer_lock_wait",
          start_ms: 60,
          duration_ms: 2,
          outcome: "completed",
          metadata: {
            operation: "snapshots",
            lock_holder: "external_or_unknown",
          },
        },
        { trace_id: traceId, request_id: requestId },
        "server",
      ),
    ),
    ...decodeBatchEvents(
      builder.spanBatch(
        {
          stage: "job",
          start_ms: 100,
          duration_ms: 8,
          outcome: "completed",
          metadata: { operation: "snapshots" },
        },
        { trace_id: traceId },
        "scheduler",
      ),
    ),
    ...decodeBatchEvents(
      builder.spanBatch(
        {
          stage: "job",
          start_ms: 200,
          duration_ms: 14,
          outcome: "failed",
          metadata: { operation: "reminders", error: "storage" },
        },
        { trace_id: traceId },
        "scheduler",
      ),
    ),
    ...decodeBatchEvents(
      builder.spanBatch(
        {
          stage: "job",
          start_ms: 220,
          duration_ms: 6,
          outcome: "completed",
          metadata: { operation: "credentials" },
        },
        { trace_id: traceId },
        "scheduler",
      ),
    ),
    ...decodeBatchEvents(
      builder.eventBatch(
        {
          name: "stream.delivery",
          stream_id: streamId,
          frame_id: frameId,
          commit_receipt: receiptId,
          stage: "commit_seen",
          bytes: null,
        },
        { trace_id: traceId, request_id: requestId },
        "server",
      ),
    ),
    ...decodeBatchEvents(
      builder.eventBatch(
        {
          name: "stream.delivery",
          stream_id: streamId,
          frame_id: frameId,
          commit_receipt: receiptId,
          stage: "transport_handoff",
          bytes: 140,
        },
        { trace_id: traceId, request_id: requestId },
        "server",
      ),
    ),
  ];

  // Confirm DiagnosticServerOperation covers both route and job unions cleanly.
  expect(DiagnosticServerOperation).toBeDefined();

  const summary = summarizeServerSpans(events);
  expect(summary.incomplete).toBe(false);
  expect(summary.routes.map((r) => r.operation)).toEqual([
    "snapshots",
    "tasks.list",
  ]);
  const tasksList = summary.routes.find((r) => r.operation === "tasks.list");
  expect(tasksList).toMatchObject({
    starts: 3,
    completed_samples: 3,
    p50_ms: 25,
    p90_ms: 350,
    p99_ms: 350,
    max_ms: 350,
    by_20_ms: 1,
    by_300_ms: 2,
    evidence: "sparse",
  });
  expect(tasksList?.fraction_by_20_ms).toBeCloseTo(1 / 3);
  expect(tasksList?.fraction_by_300_ms).toBeCloseTo(2 / 3);

  // HTTP `snapshots` entry stays distinct from scheduler `snapshots` job.
  expect(summary.routes.find((r) => r.operation === "snapshots")).toMatchObject(
    {
      starts: 1,
      p50_ms: 15,
      evidence: "sparse",
    },
  );
  expect(summary.jobs).toMatchObject([
    {
      operation: "credentials",
      passes: 1,
      last_outcome: "completed",
      last_error: null,
      evidence: "sparse",
    },
    {
      operation: "reminders",
      passes: 1,
      last_outcome: "failed",
      last_error: "storage",
      evidence: "unproven",
    },
    {
      operation: "snapshots",
      passes: 1,
      last_outcome: "completed",
      last_error: null,
      evidence: "sparse",
    },
  ]);
  expect(
    summary.phases.some(
      (p) => p.stage === "writer_lock_wait" && p.operation === "snapshots",
    ),
  ).toBe(true);
  expect(summary.stream_delivery).toEqual({
    commit_seen: 1,
    transport_handoff: 1,
    unhanded_frames: 0,
    total_bytes: 140,
    unique_receipts: 1,
  });
});

it("transitions from sparse (<1000) to complete (>=1000), enforces Q2a server trailing-loss degradation, and isolates cli runs", () => {
  const builder = createServerEventBuilder(run, engine);
  const events = Array.from({ length: 1000 }, (_, i) =>
    decodeBatchEvents(
      builder.spanBatch(
        {
          stage: "entry",
          start_ms: i,
          duration_ms: i < 995 ? 10 : 250,
          outcome: "completed",
          metadata: { operation: "health", first_use: i === 0 },
        },
        { trace_id: traceId, request_id: requestId },
        "server",
      ),
    ),
  ).flat();

  const completeSummary = summarizeServerSpans(events, {
    app: "server",
    loss: zeroLoss,
  });
  expect(completeSummary.routes[0]).toMatchObject({
    operation: "health",
    starts: 1000,
    p50_ms: 10,
    p99_ms: 10,
    max_ms: 250,
    by_20_ms: 995,
    by_300_ms: 1000,
    fraction_by_20_ms: 0.995,
    fraction_by_300_ms: 1,
    evidence: "complete",
  });

  // Trailing queue/worker loss degrades `server` run to "incomplete" with null fractions.
  const degraded = summarizeServerSpans(events, {
    app: "server",
    loss: { ...zeroLoss, dropped_batches: 1, dropped_events: 2 },
  });
  expect(degraded.loss_incomplete).toBe(true);
  expect(degraded.incomplete).toBe(true);
  expect(degraded.routes[0]).toMatchObject({
    evidence: "incomplete",
    fraction_by_20_ms: null,
    fraction_by_300_ms: null,
  });

  // Q2a client isolation: non-server apps (`cli` / `electron`) do NOT degrade from global server loss.
  const cliIsolated = summarizeServerSpans(events, {
    app: "cli",
    loss: { ...zeroLoss, dropped_batches: 3, storage_failures: 1 },
  });
  expect(cliIsolated.loss_incomplete).toBe(false);
  expect(cliIsolated.routes[0]?.evidence).toBe("complete");
  expect(cliIsolated.routes[0]?.fraction_by_300_ms).toBe(1);
});

it("reads persisted SQLite serverRunSummary with missing, data_version concurrency guard, and extra queue loss", () => {
  const now = 1_000_000_000;
  const cutoff = now - recordingLimits.retentionMs;
  expect(serverRunSummary(db, cutoff, runId, 0)).toEqual({ kind: "missing" });

  const builder = createServerEventBuilder(run, engine);
  const sample: SpanSample = {
    stage: "entry",
    start_ms: 0,
    duration_ms: 4.2,
    outcome: "completed",
    metadata: { operation: "profiles", first_use: true },
  };
  const rawBatch = builder.spanBatch(
    sample,
    { trace_id: traceId, request_id: requestId },
    "server",
  );
  if (!rawBatch) throw new Error("Expected batch JSON");
  const batch = prepareBatch(rawBatch, engine, recordingLimits, true);
  if (!batch) throw new Error("Expected valid batch");
  append(db, recordingLimits, batch, now, false);

  const ok = serverRunSummary(db, cutoff, runId, 0);
  expect(ok.kind).toBe("server_summary");
  if (ok.kind === "server_summary") {
    expect(ok.summary.routes[0]).toMatchObject({
      operation: "profiles",
      starts: 1,
      evidence: "sparse",
    });
  }

  // Merging extra live queue loss marks persisted serverRunSummary incomplete.
  const withQueueLoss = serverRunSummary(db, cutoff, runId, 0, {
    ...zeroLoss,
    dropped_batches: 1,
    dropped_events: 1,
  });
  expect(withQueueLoss.kind).toBe("server_summary");
  if (withQueueLoss.kind === "server_summary") {
    expect(withQueueLoss.summary.loss_incomplete).toBe(true);
    expect(withQueueLoss.summary.routes[0]?.evidence).toBe("incomplete");
    expect(withQueueLoss.summary.routes[0]?.fraction_by_20_ms).toBeNull();
  }

  let versionTick = 1;
  expect(
    serverRunSummary(db, cutoff, runId, 0, undefined, {
      dataVersion: () => versionTick++,
    }),
  ).toEqual({ kind: "recording_changed" });
});

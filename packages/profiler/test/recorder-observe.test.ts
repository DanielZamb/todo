import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, it } from "@effect/vitest";
import { append } from "../src/recorder/append.ts";
import { createServerEventBuilder } from "../src/recorder/index.ts";
import { prepareBatch, recordingLimits } from "../src/recorder/metadata.ts";
import { showRun } from "../src/recorder/read.ts";
import { ddl } from "../src/recorder/schema.ts";
import { recentSpans, windowSummary } from "../src/recorder/summary.ts";
import type {
  DiagnosticRequestId,
  DiagnosticTraceId,
} from "../src/vocabulary.ts";

const runId = "11111111-1111-4111-8111-111111111111";
const httpTraceId =
  "22222222-2222-4222-8222-222222222222" as typeof DiagnosticTraceId.Type;
const httpRequestId =
  "33333333-3333-4333-8333-333333333333" as typeof DiagnosticRequestId.Type;
const schedulerTraceId =
  "44444444-4444-4444-8444-444444444444" as typeof DiagnosticTraceId.Type;
const streamId = "55555555-5555-4555-8555-555555555555";
const frameId = "66666666-6666-4666-8666-666666666666";
const commitReceipt = "77777777-7777-4777-8777-777777777777";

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

let db: Database;
beforeEach(() => {
  db = new Database(":memory:");
  db.exec(ddl);
});
afterEach(() => db.close());

it("assigns independent contiguous per-role sequences for interleaved server spans, stream.delivery events, and scheduler spans without breaking showRun or summary queries", () => {
  const builder = createServerEventBuilder(run, engine);
  const now = 1_000_000_000;
  const cutoff = now - recordingLimits.retentionMs;

  const entryBatch = builder.spanBatch(
    {
      stage: "entry",
      start_ms: 10,
      duration_ms: 4.5,
      outcome: "completed",
      metadata: { operation: "tasks.list", first_use: true },
    },
    { trace_id: httpTraceId, request_id: httpRequestId },
    "server",
  );
  expect(entryBatch).not.toBeNull();

  const batches = [
    entryBatch as string,
    builder.eventBatch(
      {
        name: "stream.delivery",
        stream_id: streamId,
        frame_id: frameId,
        commit_receipt: commitReceipt,
        stage: "commit_seen",
        bytes: null,
      },
      { trace_id: httpTraceId, request_id: httpRequestId },
      "server",
    ),
    builder.spanBatch(
      {
        stage: "job",
        start_ms: 20,
        duration_ms: 2.1,
        outcome: "completed",
        metadata: { operation: "reminders" },
      },
      { trace_id: schedulerTraceId },
      "scheduler",
    ) as string,
    builder.eventBatch(
      {
        name: "stream.delivery",
        stream_id: streamId,
        frame_id: frameId,
        commit_receipt: commitReceipt,
        stage: "transport_handoff",
        bytes: 128,
      },
      { trace_id: httpTraceId, request_id: httpRequestId },
      "server",
    ),
    builder.spanBatch(
      {
        stage: "wal.begin",
        start_ms: 21,
        duration_ms: 0.7,
        outcome: "completed",
        metadata: { busy_count: 0 },
      },
      { trace_id: schedulerTraceId },
      "scheduler",
    ) as string,
    builder.spanBatch(
      {
        stage: "handler",
        start_ms: 11,
        duration_ms: 25,
        outcome: "completed",
        metadata: { operation: "tasks.list" },
      },
      { trace_id: httpTraceId, request_id: httpRequestId },
      "server",
    ) as string,
  ];

  for (const [index, raw] of batches.entries()) {
    const prepared = prepareBatch(raw, engine, recordingLimits, true);
    expect(prepared).not.toBeNull();
    const receipt = append(db, recordingLimits, prepared!, now + index);
    expect(receipt).toMatchObject({
      kind: "stored",
      duplicate: false,
      events: 1,
    });
  }

  const rows = db
    .query<{ role: string; sequence: number }, []>(
      "SELECT role, sequence FROM events ORDER BY ordinal",
    )
    .all();
  expect(rows).toEqual([
    { role: "server", sequence: 1 },
    { role: "server", sequence: 2 },
    { role: "scheduler", sequence: 1 },
    { role: "server", sequence: 3 },
    { role: "scheduler", sequence: 2 },
    { role: "server", sequence: 4 },
  ]);

  const shown = showRun(db, cutoff, runId, 0);
  expect(shown.kind).toBe("show");
  if (shown.kind === "show") {
    expect(shown.sequence_gaps).toBe(0);
    expect(shown.clock_discontinuities).toBe(0);
  }

  // windowSummary and recentSpans for M6-8b include both server and scheduler
  // span.finished events while filtering out stream.delivery events.
  const summary = windowSummary(db, runId, cutoff);
  const totalCounted = summary.tallies.reduce((sum, row) => sum + row.count, 0);
  expect(totalCounted).toBe(4);
  expect(summary.tallies.map((row) => row.stage).sort()).toEqual([
    "entry",
    "handler",
    "job",
    "wal.begin",
  ]);
  expect(summary.slow).toHaveLength(1);
  expect(summary.slow[0]?.stage).toBe("handler");

  const recent = recentSpans(db, runId, cutoff, 32);
  expect(recent.total).toBe(4);
  expect(recent.spans.map((span) => span.stage).sort()).toEqual([
    "entry",
    "handler",
    "job",
    "wal.begin",
  ]);
});

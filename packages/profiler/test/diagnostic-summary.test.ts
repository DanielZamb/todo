import { expect, it } from "@effect/vitest";
import {
  buildProfiler,
  buildProfilerSample,
  diagnosticBuckets,
  diagnosticOutcomeOrder,
  diagnosticUnobserved,
  histogramQuantile,
  importantDiagnosticDuration,
  recentSpanLimit,
  type SpanTally,
  slowSpanLimit,
  slowSpanMs,
  spanSummaryKeyLimit,
  type WindowSummary,
} from "../src/index.ts";

const runId = "11111111-1111-4111-8111-111111111111";
const noLoss = {
  dropped_batches: 0,
  dropped_events: 0,
  expired_events: 0,
  capacity_events: 0,
  storage_failures: 0,
  duplicate_batches: 0,
  admission_bytes: 0,
};
const tally = (
  stage: string,
  bucket: number,
  count: number,
  outcome = "completed",
  category = "unknown",
): SpanTally => ({ stage, category, outcome, bucket, count });
const summary = (
  tallies: readonly SpanTally[],
  extra: Partial<WindowSummary> = {},
): WindowSummary => ({
  tallies,
  slow: [],
  slowTotal: 0,
  loss: { ...noLoss },
  ...extra,
});

it("takes a quantile as the upper bound of the bucket where the running count reaches its rank", () => {
  const buckets = [0, 5, 4, 2, 1, 0, 0, 0, 0, 0, 0];
  expect(histogramQuantile(buckets, 12, 0.5)).toBe(8);
  expect(histogramQuantile(buckets, 12, 0.9)).toBe(16);
  expect(histogramQuantile(buckets, 12, 0.99)).toBe(20);
  expect(histogramQuantile([3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 3, 0.5)).toBe(1);
  // The rank rounds up: 10 values, the 90th percentile is the 9th.
  expect(histogramQuantile([0, 9, 1, 0, 0, 0, 0, 0, 0, 0, 0], 10, 0.9)).toBe(4);
  expect(histogramQuantile([0, 8, 2, 0, 0, 0, 0, 0, 0, 0, 0], 10, 0.9)).toBe(8);
});

it("has no quantile for an empty window, nor for one that falls in the open last bucket", () => {
  expect(
    histogramQuantile([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0, 0.5),
  ).toBeNull();
  expect(
    histogramQuantile([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4], 4, 0.5),
  ).toBeNull();
  // 99 fast, 1 slow beyond 5,000 ms: the median is bounded, the 99.9th is open.
  const buckets = [99, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];
  expect(histogramQuantile(buckets, 100, 0.5)).toBe(1);
  expect(histogramQuantile(buckets, 100, 0.999)).toBeNull();
});

it("counts every finished Span into a histogram, a row per stage and per category, with outcomes in their order", () => {
  const profiler = buildProfiler(
    runId,
    summary([
      tally("handler", 0, 6),
      tally("handler", 2, 3),
      tally("handler", 3, 1, "failed"),
      tally("database", 1, 4, "completed", "write"),
      tally("authentication", 0, 2, "refused", "unknown"),
    ]),
  );
  expect(profiler).toBeDefined();
  if (!profiler) return;
  expect(profiler.finished).toBe(16);
  expect(profiler.histogram.counts).toEqual([8, 4, 3, 1, 0, 0, 0, 0, 0, 0, 0]);
  expect(profiler.histogram.upper_ms).toEqual([...diagnosticBuckets, null]);
  expect(profiler.stages.map(({ key }) => key)).toEqual([
    "authentication",
    "database",
    "handler",
  ]);
  const handler = profiler.stages.find(({ key }) => key === "handler");
  expect(handler?.finished).toBe(10);
  expect(handler?.p50_ms).toBe(1);
  expect(handler?.p90_ms).toBe(8);
  expect(handler?.p99_ms).toBe(16);
  const failed = diagnosticOutcomeOrder.indexOf("failed");
  expect(handler?.outcomes[0]).toBe(9);
  expect(handler?.outcomes[failed]).toBe(1);
  expect(handler?.outcomes).toHaveLength(diagnosticOutcomeOrder.length);
  expect(
    profiler.categories.map(({ key, finished }) => [key, finished]),
  ).toEqual([
    ["unknown", 12],
    ["write", 4],
  ]);
  expect(profiler.outcome_order).toEqual([...diagnosticOutcomeOrder]);
});

it("states the window, the run, the budget and what is not measured, and never a started or unfinished count", () => {
  const profiler = buildProfiler(runId, summary([tally("handler", 0, 1)]));
  expect(profiler).toMatchObject({
    schema_version: 2,
    run_id: runId,
    enabled: true,
    window_seconds: 300,
    unit: "span",
    quantiles: "histogram_upper_bound",
    budget_bytes: 49_152,
  });
  expect(profiler?.unobserved).toEqual([...diagnosticUnobserved]);
  expect(profiler?.unobserved).toEqual([
    "socket_accept_to_entry",
    "response_handoff",
    "body_completion",
    "client_receipt",
    "cross_process_commit",
  ]);
  for (const measured of ["entry", "writer_lock_wait", "stream_delivery"]) {
    expect(profiler?.unobserved).not.toContain(measured);
  }
  for (const key of [
    "started",
    "unfinished",
    "active",
    "lost_starts",
    "deliveries",
  ])
    expect(Object.keys(profiler ?? {})).not.toContain(key);
  expect(
    buildProfiler(runId, summary([tally("handler", 0, 1)]), false)?.enabled,
  ).toBe(false);
});

it("carries the recorder's loss counters as they were", () => {
  const loss = {
    dropped_batches: 3,
    dropped_events: 40,
    expired_events: 5,
    capacity_events: 6,
    storage_failures: 7,
    duplicate_batches: 8,
    admission_bytes: 4096,
  };
  expect(buildProfiler(runId, summary([], { loss }))?.loss).toEqual(loss);
});

it("is an empty profiler object when the window holds no Span", () => {
  const profiler = buildProfiler(runId, summary([]));
  expect(profiler?.finished).toBe(0);
  expect(profiler?.stages).toEqual([]);
  expect(profiler?.categories).toEqual([]);
  expect(profiler?.histogram.counts).toEqual(Array(11).fill(0));
});

it("gives 64 stages a row each and counts the rest under unknown", () => {
  expect(spanSummaryKeyLimit).toBe(64);
  const many = Array.from({ length: 70 }, (_, index) =>
    tally(`stage-${String(index).padStart(2, "0")}`, 0, 1),
  );
  const profiler = buildProfiler(runId, summary(many));
  expect(profiler?.stages).toHaveLength(65);
  const unknown = profiler?.stages.find(({ key }) => key === "unknown");
  expect(unknown?.finished).toBe(6);
  expect(profiler?.finished).toBe(70);
});

it("lists at most the newest eight slow Spans, and counts what it could not list", () => {
  expect(slowSpanLimit).toBe(8);
  const slow = Array.from({ length: 8 }, (_, index) => ({
    stage: "handler",
    duration_ms: 30 + index,
    outcome: "completed",
    ...(index === 7
      ? { request_id: "c1000000-0000-4000-8000-000000000001" }
      : {}),
  }));
  const profiler = buildProfiler(
    runId,
    summary([tally("handler", 5, 20)], { slow, slowTotal: 20 }),
  );
  expect(profiler?.slow).toHaveLength(8);
  expect(profiler?.slow.map(({ duration_ms }) => duration_ms)).toEqual(
    slow.map(({ duration_ms }) => duration_ms),
  );
  expect(profiler?.slow[7]?.request_id).toBe(
    "c1000000-0000-4000-8000-000000000001",
  );
  expect(profiler?.omitted).toEqual({ slow: 12, "slow.important": 12 });
  const none = buildProfiler(runId, summary([tally("handler", 0, 1)]));
  expect(none?.omitted).toEqual({ slow: 0, "slow.important": 0 });
});

it("leaves out the profiler object when the recorder gave a row it does not know", () => {
  expect(
    buildProfiler(
      runId,
      summary([tally("handler", 0, 1)], {
        slow: [{ stage: "bogus", duration_ms: 30, outcome: "completed" }],
        slowTotal: 1,
      }),
    ),
  ).toBeUndefined();
  expect(buildProfiler("not-a-run", summary([]))).toBeUndefined();
});

it("skips a count whose bucket or outcome is not known, so the histogram and the rows agree", () => {
  const profiler = buildProfiler(
    runId,
    summary([
      tally("handler", 0, 2),
      tally("handler", 11, 5),
      tally("handler", -1, 5),
      tally("handler", 0, 7, "exploded"),
    ]),
  );
  expect(profiler?.finished).toBe(2);
  expect(profiler?.stages[0]?.finished).toBe(2);
});

it("keeps at most 32 recent Spans in the detail sample, with how many the window holds", () => {
  expect(recentSpanLimit).toBe(32);
  const spans = Array.from({ length: 40 }, (_, index) => ({
    stage: "handler",
    duration_ms: index,
    outcome: "completed",
  }));
  const sample = buildProfilerSample(runId, { total: 900, spans });
  expect(sample?.total_recent).toBe(900);
  expect(sample?.recent).toHaveLength(32);
  expect(sample?.recent[0]?.duration_ms).toBe(0);
  expect(sample?.schema_version).toBe(1);
  expect(sample?.run_id).toBe(runId);
  expect(
    buildProfilerSample(runId, {
      total: 1,
      spans: [{ stage: "bogus", duration_ms: 1, outcome: "completed" }],
    }),
  ).toBeUndefined();
  const named = buildProfilerSample(runId, {
    total: 1,
    spans: [
      {
        stage: "handler",
        duration_ms: 1,
        outcome: "completed",
        operation: "tasks.move",
        trace_id: "c1000000-0000-4000-8000-000000000001",
        request_id: "c1000000-0000-4000-8000-000000000002",
        action_id: "c1000000-0000-4000-8000-000000000003",
      },
    ],
  });
  expect(named?.recent[0]?.operation).toBe("tasks.move");
});

it("calls a Span slow at the same 20 ms the request and sample bounds use", () => {
  expect(slowSpanMs).toBe(20);
  expect(importantDiagnosticDuration(slowSpanMs)).toBe(true);
  expect(importantDiagnosticDuration(slowSpanMs - 0.001)).toBe(false);
});

it("keeps counting a stage that has a row after the 64 are taken, and counts a new one under unknown", () => {
  const first = Array.from({ length: 64 }, (_, index) =>
    tally(`stage-${String(index).padStart(2, "0")}`, 0, 1),
  );
  const profiler = buildProfiler(
    runId,
    summary([
      ...first,
      tally("stage-late", 0, 4),
      tally("stage-00", 1, 2),
      tally("stage-late", 0, 1),
    ]),
  );
  expect(profiler?.stages).toHaveLength(65);
  const byKey = new Map(profiler?.stages.map((row) => [row.key, row]));
  expect(byKey.get("stage-00")?.finished).toBe(3);
  expect(byKey.get("unknown")?.finished).toBe(5);
  expect(byKey.has("stage-late")).toBe(false);
});

it("counts a Span longer than the last bound in the open bucket, and has no upper bound for it", () => {
  const profiler = buildProfiler(
    runId,
    summary([tally("handler", 0, 1), tally("handler", 10, 3)]),
  );
  expect(profiler?.finished).toBe(4);
  expect(profiler?.histogram.counts[10]).toBe(3);
  expect(profiler?.histogram.counts[0]).toBe(1);
  const handler = profiler?.stages[0];
  expect(handler?.p50_ms).toBeNull();
  expect(handler?.p99_ms).toBeNull();
});

it("keeps the newest eight of the slow Spans it was given", () => {
  const slow = Array.from({ length: 11 }, (_, index) => ({
    stage: "handler",
    duration_ms: 20 + index,
    outcome: "completed",
  }));
  const profiler = buildProfiler(
    runId,
    summary([tally("handler", 5, 11)], { slow, slowTotal: 11 }),
  );
  expect(profiler?.slow.map(({ duration_ms }) => duration_ms)).toEqual([
    23, 24, 25, 26, 27, 28, 29, 30,
  ]);
  expect(profiler?.omitted.slow).toBe(3);
});

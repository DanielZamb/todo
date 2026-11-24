import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, it } from "@effect/vitest";
import { slowSpanLimit } from "../src/diagnostic-summary.ts";
import { ddl } from "../src/recorder/schema.ts";
import { recentSpans, windowSummary } from "../src/recorder/summary.ts";

// The two reads the Diagnostics profiler object asks of the recorder, on a
// database made by the recorder's own DDL in memory. The worker around them is
// the packaged `profiler-recorder` test's.
const run = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const since = 1_000_000;
let db: Database;
let sequence = 0;

beforeEach(() => {
  db = new Database(":memory:");
  db.exec(ddl);
  sequence = 0;
  for (const id of [run, other])
    db.query("INSERT INTO runs VALUES (?,?,?,?,?)").run(
      id,
      "server",
      JSON.stringify({ run_id: id, app: "server" }),
      "{}",
      since,
    );
});
afterEach(() => db.close());

type Span = {
  run?: string;
  stage?: string;
  duration?: number;
  outcome?: string;
  received?: number;
  category?: string | null;
  name?: string;
  request_id?: string;
  operation?: unknown;
  trace_id?: string;
  action_id?: string;
};

function add(span: Span = {}) {
  const id = span.run ?? run;
  const batch = `b${++sequence}`;
  const received = span.received ?? since + 10;
  const content = JSON.stringify({
    name: span.name ?? "span.finished",
    run_id: id,
    process_role: "server",
    sequence,
    stage: span.stage ?? "handler",
    duration_ms: span.duration ?? 2,
    outcome: span.outcome ?? "completed",
    ...(span.category === null
      ? {}
      : { category: { inventory_id: span.category ?? "unknown" } }),
    ...(span.request_id ? { request_id: span.request_id } : {}),
    ...(span.trace_id ? { trace_id: span.trace_id } : {}),
    ...(span.action_id ? { action_id: span.action_id } : {}),
    ...(span.operation === undefined
      ? {}
      : { metadata: { operation: span.operation } }),
  });
  db.query("INSERT INTO batches VALUES (?,?,?,?)").run(
    id,
    batch,
    "f",
    received,
  );
  db.query(
    `INSERT INTO events(run,batch,role,sequence,content,fingerprint,received,charge)
     VALUES (?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    batch,
    "server",
    sequence,
    content,
    "f",
    received,
    2 * content.length + 4096,
  );
}

const tallies = (from = since) =>
  windowSummary(db, run, from).tallies.map(
    ({ stage, category, outcome, bucket, count }) => [
      stage,
      category,
      outcome,
      bucket,
      count,
    ],
  );

it("puts a duration in the first bucket whose upper bound it does not pass", () => {
  const edges: [number, number][] = [
    [0, 0],
    [1, 0],
    [1.0001, 1],
    [4, 1],
    [4.5, 2],
    [8, 2],
    [16, 3],
    [16.1, 4],
    [20, 4],
    [20.5, 5],
    [50, 5],
    [100, 6],
    [300, 7],
    [1000, 8],
    [5000, 9],
    [5000.1, 10],
    [90_000, 10],
  ];
  for (const [duration] of edges) add({ duration });
  const buckets = windowSummary(db, run, since).tallies;
  const expected = new Map<number, number>();
  for (const [, bucket] of edges)
    expected.set(bucket, (expected.get(bucket) ?? 0) + 1);
  expect(
    Object.fromEntries(buckets.map(({ bucket, count }) => [bucket, count])),
  ).toEqual(Object.fromEntries(expected));
});

it("counts a Span by its stage, category, outcome and bucket", () => {
  add({ stage: "handler", duration: 2 });
  add({ stage: "handler", duration: 3 });
  add({ stage: "handler", duration: 3, outcome: "failed" });
  add({ stage: "database", duration: 30, category: "write" });
  add({ stage: "database", duration: 30, category: null });
  expect(tallies()).toEqual([
    ["database", "unknown", "completed", 5, 1],
    ["database", "write", "completed", 5, 1],
    ["handler", "unknown", "completed", 1, 2],
    ["handler", "unknown", "failed", 1, 1],
  ]);
});

it("reads the window from the instant it was received, a Span at exactly that instant is in", () => {
  add({ received: since - 1, stage: "before" });
  add({ received: since, stage: "edge" });
  add({ received: since + 1, stage: "inside" });
  expect(tallies().map(([stage]) => stage)).toEqual(["edge", "inside"]);
  expect(tallies(since + 1).map(([stage]) => stage)).toEqual(["inside"]);
  expect(tallies(since + 2)).toEqual([]);
});

it("reads one run, and only what a Span finished", () => {
  add({ stage: "mine" });
  add({ run: other, stage: "theirs" });
  add({ name: "ui.action.ended", stage: "notaspan" });
  expect(tallies().map(([stage]) => stage)).toEqual(["mine"]);
  expect(
    windowSummary(db, other, since).tallies.map(({ stage }) => stage),
  ).toEqual(["theirs"]);
});

it("lists the newest eight slow or not completed Spans, oldest first, and counts them all", () => {
  expect(slowSpanLimit).toBe(8);
  add({ duration: 19.9, stage: "fast" });
  for (let index = 0; index < 10; index++)
    add({ duration: 20 + index, stage: "handler" });
  add({
    duration: 1,
    outcome: "refused",
    stage: "authentication",
    request_id: "c1000000-0000-4000-8000-000000000001",
  });
  add({ duration: 1, outcome: "completed", stage: "fast" });
  const summary = windowSummary(db, run, since);
  expect(summary.slowTotal).toBe(11);
  expect(summary.slow).toHaveLength(8);
  expect(summary.slow.map(({ duration_ms }) => duration_ms)).toEqual([
    23, 24, 25, 26, 27, 28, 29, 1,
  ]);
  expect(summary.slow[7]).toEqual({
    stage: "authentication",
    duration_ms: 1,
    outcome: "refused",
    request_id: "c1000000-0000-4000-8000-000000000001",
  });
  expect(summary.slow[0]).not.toHaveProperty("request_id");
});

it("calls a Span slow at 20 ms exactly, and not before", () => {
  add({ duration: 19.999 });
  expect(windowSummary(db, run, since).slowTotal).toBe(0);
  add({ duration: 20 });
  expect(windowSummary(db, run, since).slowTotal).toBe(1);
});

it("counts only the window's slow Spans", () => {
  add({ duration: 50, received: since - 5 });
  add({ duration: 50, received: since + 5 });
  expect(windowSummary(db, run, since).slowTotal).toBe(1);
});

it("carries the loss counters the recorder keeps, and the admission it charges for its runs", () => {
  db.query("INSERT INTO counters VALUES (?,?)").run("dropped_events", 12);
  db.query("INSERT INTO counters VALUES (?,?)").run("capacity_events", 3);
  const { loss } = windowSummary(db, run, since);
  expect(loss.dropped_events).toBe(12);
  expect(loss.capacity_events).toBe(3);
  expect(loss.dropped_batches).toBe(0);
  expect(loss.admission_bytes).toBe(2 * 4096);
});

it("is empty when the run has recorded nothing in the window", () => {
  const summary = windowSummary(db, run, since);
  expect(summary).toMatchObject({ tallies: [], slow: [], slowTotal: 0 });
  expect(recentSpans(db, run, since, 32)).toEqual({ total: 0, spans: [] });
});

it("lists the slow and not completed Spans first, then the newest, newest first, with the window's total", () => {
  for (let index = 0; index < 6; index++)
    add({ duration: 2, stage: "handler", operation: `op-${index}` });
  add({ duration: 90, stage: "database", operation: "slow-old" });
  for (let index = 6; index < 12; index++)
    add({ duration: 2, stage: "handler", operation: `op-${index}` });
  add({ duration: 1, outcome: "failed", stage: "domain", operation: "failed" });
  add({ duration: 2, stage: "handler", operation: "newest" });
  const recent = recentSpans(db, run, since, 5);
  expect(recent.total).toBe(15);
  // The failed and the slow Span are chosen over newer ordinary ones; the rest are the newest.
  expect(recent.spans.map(({ operation }) => operation)).toEqual([
    "newest",
    "failed",
    "op-11",
    "op-10",
    "slow-old",
  ]);
});

it("names the joins a recent Span carries, and leaves out those it does not", () => {
  add({
    duration: 3,
    stage: "handler",
    operation: "tasks.move",
    trace_id: "c1000000-0000-4000-8000-000000000001",
    request_id: "c1000000-0000-4000-8000-000000000002",
    action_id: "c1000000-0000-4000-8000-000000000003",
  });
  add({ duration: 4, stage: "database", operation: 17 });
  const spans = recentSpans(db, run, since, 32).spans;
  expect(spans[1]).toEqual({
    stage: "handler",
    duration_ms: 3,
    outcome: "completed",
    operation: "tasks.move",
    trace_id: "c1000000-0000-4000-8000-000000000001",
    request_id: "c1000000-0000-4000-8000-000000000002",
    action_id: "c1000000-0000-4000-8000-000000000003",
  });
  expect(spans[0]).toEqual({
    stage: "database",
    duration_ms: 4,
    outcome: "completed",
  });
});

it("reads one run's recent Spans in the window only", () => {
  add({ received: since - 1, stage: "before" });
  add({ stage: "inside" });
  add({ run: other, stage: "theirs" });
  add({ name: "ui.action.ended", stage: "notaspan" });
  const recent = recentSpans(db, run, since, 32);
  expect(recent.total).toBe(1);
  expect(recent.spans.map(({ stage }) => stage)).toEqual(["inside"]);
});

it("returns no more Spans than asked", () => {
  for (let index = 0; index < 10; index++) add({ duration: 2 });
  expect(recentSpans(db, run, since, 3).spans).toHaveLength(3);
  expect(recentSpans(db, run, since, 3).total).toBe(10);
  expect(recentSpans(db, run, since, 1).spans).toHaveLength(1);
});

it("holds a summary to 4,096 rows", () => {
  for (let index = 0; index < 4100; index++) add({ stage: `stage-${index}` });
  expect(windowSummary(db, run, since).tallies).toHaveLength(4096);
});

import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, it } from "@effect/vitest";
import { emptyRecordingAdmission, makeDiagnosticEvent } from "../src/index.ts";
import { append } from "../src/recorder/append.ts";
import { prepareBatch, recordingLimits } from "../src/recorder/metadata.ts";
import { compareRuns, readPage, runs, showRun } from "../src/recorder/read.ts";
import { ddl } from "../src/recorder/schema.ts";

const runA = "11111111-1111-4111-8111-111111111111";
const runB = "22222222-2222-4222-8222-222222222222";
const runC = "33333333-3333-4333-8333-333333333333";
const batch1 = "44444444-4444-4444-8444-444444444444";
const batch2 = "55555555-5555-4555-8555-555555555555";
const batch3 = "66666666-6666-4666-8666-666666666666";
const traceId = "77777777-7777-4777-8777-777777777777";
const action1 = "88888888-8888-4888-8888-888888888888";
const action2 = "99999999-9999-4999-8999-999999999999";

const buildA = "a".repeat(64);
const buildB = "b".repeat(64);
const contractId = "c".repeat(64);
const now = 1_000_000_000;
const cutoff = now - recordingLimits.retentionMs;

const engine = {
  version: "3.54.1",
  sourceId: `2026-10-16 14:45:20 ${"e".repeat(64)}`,
};
const comparison = {
  fixture_hash: "1".repeat(64),
  script_hash: "2".repeat(64),
  environment_hash: "3".repeat(64),
  configuration: "release" as const,
  render_stage: "presented_frame" as const,
  concurrency: 4,
};

let db: Database;
beforeEach(() => {
  db = new Database(":memory:");
  db.exec(ddl);
});
afterEach(() => db.close());

const spanId = (seq: number) =>
  `aaaa0000-0000-4000-8000-${String(seq).padStart(12, "0")}`;

function makeCliEvent(
  runId: string,
  seq: number,
  overrides: Record<string, unknown> = {},
) {
  return makeDiagnosticEvent({
    schema_version: 1,
    run_id: runId,
    process_role: "cli",
    build_id: buildA,
    contract_id: contractId,
    category: { inventory_id: "C02", subtype: "list" },
    mode: "terminal",
    input_kind: "command",
    workload: "warm",
    sequence: seq,
    monotonic_ms: seq * 10,
    clock_unit: "ms",
    trace_id: traceId,
    span_id: spanId(seq),
    action_id: action1,
    name: "ui.input.observed",
    ...overrides,
  } as Parameters<typeof makeDiagnosticEvent>[0]);
}

function batchOf(
  batchId: string,
  runId: string,
  events: unknown[],
  extraRun: Record<string, unknown> = {},
  trusted = false,
) {
  const raw = JSON.stringify({
    schema_version: 1,
    batch_id: batchId,
    run: {
      run_id: runId,
      app: "cli",
      build_id: buildA,
      contract_id: contractId,
      comparison,
      ...extraRun,
    },
    events,
  });
  const prepared = prepareBatch(raw, engine, recordingLimits, trusted);
  if (!prepared) throw new Error("Expected valid batch");
  return prepared;
}

it("enforces Q4 Option (b) and defense-in-depth anti-forgery guards in prepareBatch", () => {
  const ev = makeCliEvent(runA, 1);
  // Client app: "server" refused
  expect(
    prepareBatch(
      JSON.stringify({
        schema_version: 1,
        batch_id: batch1,
        run: {
          run_id: runA,
          app: "server",
          build_id: buildA,
          contract_id: contractId,
        },
        events: [{ ...ev, process_role: "server" }],
      }),
      engine,
      recordingLimits,
      false,
    ),
  ).toBeNull();
  // Trusted mode still allows server runs
  expect(
    prepareBatch(
      JSON.stringify({
        schema_version: 1,
        batch_id: batch1,
        run: {
          run_id: runA,
          app: "server",
          build_id: buildA,
          contract_id: contractId,
        },
        events: [{ ...ev, process_role: "server" }],
      }),
      engine,
      recordingLimits,
      true,
    )?.run.app,
  ).toBe("server");
  // Client engine_load Span refused on untrusted ingest
  expect(
    prepareBatch(
      JSON.stringify({
        schema_version: 1,
        batch_id: batch1,
        run: {
          run_id: runA,
          app: "cli",
          build_id: buildA,
          contract_id: contractId,
        },
        events: [
          {
            schema_version: 1,
            run_id: runA,
            process_role: "cli",
            build_id: buildA,
            contract_id: contractId,
            category: { inventory_id: "unknown", subtype: "unknown" },
            mode: "terminal",
            input_kind: "command",
            workload: "cold",
            sequence: 1,
            monotonic_ms: 10,
            clock_unit: "ms",
            trace_id: traceId,
            span_id: spanId(1),
            name: "span.finished",
            stage: "engine_load",
            start_ms: 0,
            duration_ms: 5,
            outcome: "completed",
            metadata: engine,
          },
        ],
      }),
      engine,
      recordingLimits,
      false,
    ),
  ).toBeNull();
  // Empty batch with incomplete admission accepted
  const empty = batchOf(batch1, runA, [], {
    admission: { ...emptyRecordingAdmission(), incomplete: true },
  });
  expect(empty.events).toEqual([]);
  expect(empty.admission?.incomplete).toBe(true);
});

it("rolls back dryRun ingests completely on valid and conflicting batches", () => {
  const b1 = batchOf(batch1, runA, [makeCliEvent(runA, 1)]);
  const dry = append(db, recordingLimits, b1, now, true);
  expect(dry).toMatchObject({
    kind: "validated",
    duplicate: false,
    events: 1,
    status: { bytes: 6144, batches: 1, admission_bytes: 4096 },
  });
  expect(db.query("SELECT count(*) n FROM runs").get()).toEqual({ n: 0 });
  expect(db.query("SELECT count(*) n FROM events").get()).toEqual({ n: 0 });
  expect(db.query("SELECT count(*) n FROM counters").get()).toEqual({ n: 0 });

  expect(append(db, recordingLimits, b1, now, false)).toMatchObject({
    kind: "stored",
    duplicate: false,
    events: 1,
  });

  // Conflicting dryRun must report conflict WITHOUT mutating runs.admission or counters
  const conflicting = batchOf(batch2, runA, [
    makeCliEvent(runA, 1, { monotonic_ms: 999 }),
  ]);
  expect(append(db, recordingLimits, conflicting, now, true)).toMatchObject({
    kind: "sequence_conflict",
  });
  const list = runs(db, cutoff, 0);
  expect(list.items[0]?.run.admission.incomplete).toBe(false);
  expect(list.items[0]?.run.admission.refused_batches).toBe(0);
  expect(list.status.loss.dropped_batches).toBe(0);
});

it("merges incoming admission monotonically and computes per-run counts and status", () => {
  const b1 = batchOf(batch1, runA, [makeCliEvent(runA, 1)], {
    admission: {
      ...emptyRecordingAdmission(),
      refused_batches: 1,
      unadmitted_events: 2,
      incomplete: false,
    },
  });
  expect(append(db, recordingLimits, b1, now, false)).toMatchObject({
    kind: "stored",
    admission: {
      refused_batches: 1,
      unadmitted_events: 2,
      incomplete: false,
    },
    status: { batches: 1, admission_bytes: 4096 },
  });

  const b2 = batchOf(batch2, runA, [], {
    admission: {
      ...emptyRecordingAdmission(),
      refused_batches: 0,
      unadmitted_events: 5,
      incomplete: true,
    },
  });
  const receipt2 = append(db, recordingLimits, b2, now + 1, false);
  expect(receipt2).toMatchObject({
    kind: "stored",
    duplicate: false,
    events: 0,
    admission: {
      refused_batches: 1,
      unadmitted_events: 5,
      incomplete: true,
    },
    status: {
      batches: 1,
      admission_bytes: 4096,
      loss: { duplicate_batches: 0 },
    },
  });

  const list = runs(db, cutoff, 0);
  expect(list.items).toHaveLength(1);
  expect(list.items[0]).toMatchObject({
    events: 1,
    batches: 1,
  });
  expect(list.items[0]?.bytes).toBeGreaterThan(0);
  expect(list.runs[0]?.run_id).toBe(runA);
  expect(list.status.batches).toBe(1);
  expect(list.status.admission_bytes).toBe(4096);
});

it("exports authentic batch_id and deterministic Q2 batch_id for empty-event incomplete runs", () => {
  // Case 1: empty-event incomplete run with NO batches rows -> deterministic run_id fallback
  const emptyOnly = batchOf(batch1, runA, [], {
    admission: { ...emptyRecordingAdmission(), incomplete: true },
  });
  append(db, recordingLimits, emptyOnly, now, false);
  const pageA1 = readPage(db, cutoff, runA, 0);
  const pageA2 = readPage(db, cutoff, runA, 0);
  expect(pageA1).toEqual(pageA2);
  expect(pageA1).toMatchObject({
    kind: "page",
    batch_id: runA,
    events: [],
    next: null,
  });

  // Case 2: zero visible events when a batches row still exists (old event crossed cutoff
  // before sweep, run updated via newer incomplete empty batch) -> deterministic batches.id
  const runExpired = "33333333-3333-4333-8333-333333333334";
  const persistedBatch = "44444444-4444-4444-8444-444444444445";
  const persistedFollowup = "44444444-4444-4444-8444-444444444446";
  append(
    db,
    recordingLimits,
    batchOf(persistedBatch, runExpired, [makeCliEvent(runExpired, 1)]),
    cutoff + 10,
    false,
  );
  append(
    db,
    recordingLimits,
    batchOf(persistedFollowup, runExpired, [], {
      admission: { ...emptyRecordingAdmission(), incomplete: true },
    }),
    now,
    false,
  );
  const movedCutoff = cutoff + 20;
  const expPage1 = readPage(db, movedCutoff, runExpired, 0);
  const expPage2 = readPage(db, movedCutoff, runExpired, 0);
  expect(expPage1).toEqual(expPage2);
  expect(expPage1).toMatchObject({
    kind: "page",
    batch_id: persistedBatch,
    events: [],
    next: null,
    run: { admission: { incomplete: true } },
  });

  // Case 3: populated batch + trailing page -> uses authentic events.batch
  const b = batchOf(batch2, runB, [
    makeCliEvent(runB, 1),
    makeCliEvent(runB, 2, {
      name: "ui.result.committed",
      duration_ms: 12,
      outcome: "completed",
      render_stage: "layout_complete",
      correct: true,
    }),
  ]);
  append(db, recordingLimits, b, now, false);
  const pageB = readPage(db, cutoff, runB, 0);
  expect(pageB).toMatchObject({
    kind: "page",
    batch_id: batch2,
    next: null,
    status: { batches: 2 },
  });
  if (pageB.kind === "page") expect(pageB.events).toHaveLength(2);
});

it("summarizes runs with legacy terminal markers, recoveredThrough, and data_version guards", () => {
  const b1 = batchOf(batch1, runA, [
    makeCliEvent(runA, 1),
    makeCliEvent(runA, 2, {
      name: "ui.result.committed",
      duration_ms: 15,
      outcome: "completed",
      render_stage: "layout_complete",
      correct: true,
    }),
  ]);
  append(db, recordingLimits, b1, now, false);

  expect(showRun(db, cutoff, runB, 0)).toEqual({ kind: "missing" });

  // No recovered ordinal -> recovery_uncertain = false, cli legacy layout_complete counted
  const clean = showRun(db, cutoff, runA, 0);
  expect(clean).toMatchObject({
    kind: "show",
    recovery_uncertain: false,
    clock_discontinuities: 0,
    sequence_gaps: 0,
    unattributed_lost_starts: 0,
    status: { batches: 1 },
  });
  if (clean.kind === "show") {
    expect(clean.summary[0]).toMatchObject({
      completed_samples: 1,
      p50_ms: 15,
      evidence: "sparse",
    });
  }

  // Recovered ordinal >= existing event without process.terminated clean -> recovery_uncertain = true
  const maxOrdinal =
    db.query<{ n: number }, []>("SELECT max(ordinal) n FROM events").get()?.n ??
    0;
  const uncertain = showRun(db, cutoff, runA, maxOrdinal);
  expect(uncertain).toMatchObject({
    kind: "show",
    recovery_uncertain: true,
  });
  if (uncertain.kind === "show") {
    expect(uncertain.summary[0]?.evidence).toBe("incomplete");
  }

  // PRAGMA data_version mismatch during chunked read -> recording_changed
  let tick = 1;
  expect(
    showRun(db, cutoff, runA, 0, {
      dataVersion: () => tick,
      onChunk: () => {
        tick++;
      },
    }),
  ).toEqual({ kind: "recording_changed" });
});

it("fast-fails incomparable comparisons before scanning events and compares matching builds cleanly", () => {
  // runA and runC differ in comparison.fixture_hash; give runA an invalid stored event payload
  // that would throw if compareRuns scanned events instead of fast-failing on definitions.
  const validB = batchOf(
    batch2,
    runB,
    [
      makeCliEvent(runB, 1, { build_id: buildB }),
      makeCliEvent(runB, 2, {
        build_id: buildB,
        name: "ui.result.committed",
        duration_ms: 18,
        outcome: "completed",
        render_stage: "stdout_drain",
        correct: true,
      }),
    ],
    { build_id: buildB },
  );
  const mismatchedC = batchOf(
    batch3,
    runC,
    [makeCliEvent(runC, 1, { build_id: buildB })],
    {
      build_id: buildB,
      comparison: { ...comparison, fixture_hash: "9".repeat(64) },
    },
  );
  append(db, recordingLimits, validB, now, false);
  append(db, recordingLimits, mismatchedC, now, false);

  // Poison one stored event JSON on runC to prove events table is NOT decoded on fast-fail
  db.query("UPDATE events SET content=? WHERE run=?").run(
    JSON.stringify({
      run_id: runC,
      process_role: "cli",
      sequence: 1,
      invalid: true,
    }),
    runC,
  );
  expect(compareRuns(db, cutoff, runB, runC, 0)).toEqual({
    kind: "incomparable",
    reason: "fixture_mismatch",
  });

  // Comparable pair (runA vs runB with same comparison conditions)
  const validA = batchOf(batch1, runA, [
    makeCliEvent(runA, 1, { action_id: action2 }),
    makeCliEvent(runA, 2, {
      action_id: action2,
      name: "ui.result.committed",
      duration_ms: 12,
      outcome: "completed",
      render_stage: "stdout_drain",
      correct: true,
    }),
  ]);
  append(db, recordingLimits, validA, now, false);
  const compared = compareRuns(db, cutoff, runA, runB, 0);
  expect(compared).toMatchObject({
    kind: "compare",
    comparable: true,
    before: { kind: "show", run: { run_id: runA } },
    after: { kind: "show", run: { run_id: runB } },
  });
});

it("refuses compareRuns post-scan with incomplete_run on integrity failures while preserving recording_changed precedence", () => {
  const mkPair = (suffix: string) => {
    const first = `11111111-1111-4111-8111-${suffix.padStart(12, "0")}`;
    const second = `22222222-2222-4222-8222-${suffix.padStart(12, "0")}`;
    return { first, second };
  };

  // 1. sequence_gaps > 0 (events 1 and 3, missing 2)
  {
    const { first, second } = mkPair("1");
    append(
      db,
      recordingLimits,
      batchOf(batch1, first, [
        makeCliEvent(first, 1),
        makeCliEvent(first, 3, {
          name: "ui.result.committed",
          duration_ms: 10,
          outcome: "completed",
          render_stage: "stdout_drain",
          correct: true,
        }),
      ]),
      now,
      false,
    );
    append(
      db,
      recordingLimits,
      batchOf(batch2, second, [makeCliEvent(second, 1)]),
      now,
      false,
    );
    expect(compareRuns(db, cutoff, first, second, 0)).toEqual({
      kind: "incomparable",
      reason: "incomplete_run",
    });

    // A concurrent commit between beforeShow and afterShow leaves both showRun
    // calls internally consistent (1->1 and 2->2), so only compareRuns's own
    // versionOf() !== beforeVersion guard catches cross-run drift and MUST
    // return recording_changed BEFORE post-scan incomparable.
    let calls = 0;
    expect(
      compareRuns(db, cutoff, first, second, 0, {
        dataVersion: () => (++calls <= 3 ? 1 : 2),
      }),
    ).toEqual({ kind: "recording_changed" });
  }

  // 2. clock_discontinuities > 0
  {
    const { first, second } = mkPair("2");
    append(
      db,
      recordingLimits,
      batchOf(batch1, first, [
        makeCliEvent(first, 1, { monotonic_ms: 200 }),
        makeCliEvent(first, 2, {
          monotonic_ms: 100,
          name: "ui.result.committed",
          duration_ms: 10,
          outcome: "completed",
          render_stage: "stdout_drain",
          correct: true,
        }),
      ]),
      now,
      false,
    );
    append(
      db,
      recordingLimits,
      batchOf(batch2, second, [makeCliEvent(second, 1)]),
      now,
      false,
    );
    expect(compareRuns(db, cutoff, first, second, 0)).toEqual({
      kind: "incomparable",
      reason: "incomplete_run",
    });
  }

  // 3. recovery_uncertain (recoveredThrough covers an event with no clean termination)
  {
    const { first, second } = mkPair("3");
    append(
      db,
      recordingLimits,
      batchOf(batch1, first, [makeCliEvent(first, 1)]),
      now,
      false,
    );
    append(
      db,
      recordingLimits,
      batchOf(batch2, second, [makeCliEvent(second, 1)]),
      now,
      false,
    );
    const maxOrdinal =
      db
        .query<{ n: number }, []>(
          "SELECT coalesce(max(ordinal),0) n FROM events",
        )
        .get()?.n ?? 0;
    expect(compareRuns(db, cutoff, first, second, maxOrdinal)).toEqual({
      kind: "incomparable",
      reason: "incomplete_run",
    });
  }

  // 4. unattributed_lost_starts > 0
  {
    const { first, second } = mkPair("4");
    append(
      db,
      recordingLimits,
      batchOf(batch1, first, [
        makeCliEvent(first, 1, {
          name: "recording.loss",
          category: { inventory_id: "unknown", subtype: "unknown" },
          dropped_events: 2,
          lost_starts: 2,
        }),
      ]),
      now,
      false,
    );
    append(
      db,
      recordingLimits,
      batchOf(batch2, second, [makeCliEvent(second, 1)]),
      now,
      false,
    );
    expect(compareRuns(db, cutoff, first, second, 0)).toEqual({
      kind: "incomparable",
      reason: "incomplete_run",
    });
  }
});

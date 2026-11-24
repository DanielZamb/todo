import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  admissionIncomplete,
  type DiagnosticEvent,
  emptyRecordingAdmission,
  IncomingRecordingBatch,
  IncomingRecordingRun,
  mergeRecordingAdmission,
  RecordedRecordingBatch,
  RecordedRun,
  RecordingCompare,
  RecordingExport,
  RecordingReceipt,
  RecordingRunList,
  RecordingShow,
  RecordingStatus,
  RecordingSummaryRow,
} from "../src/index.ts";

const runId = "11111111-1111-4111-8111-111111111111";
const batchId = "22222222-2222-4222-8222-222222222222";
const traceId = "33333333-3333-4333-8333-333333333333";
const spanId = "44444444-4444-4444-8444-444444444444";
const actionId = "55555555-5555-4555-8555-555555555555";
const now = "2026-11-24T00:00:00.000Z";
const buildId = "a".repeat(64);
const contractId = "b".repeat(64);
const engine = {
  version: "3.53.0",
  sourceId: `2026-11-24 00:00:00 ${"c".repeat(64)}`,
};
const comparison = {
  fixture_hash: "d".repeat(64),
  script_hash: "e".repeat(64),
  environment_hash: "f".repeat(64),
  configuration: "release" as const,
  render_stage: "presented_frame" as const,
  concurrency: 4,
};

const strict = { onExcessProperty: "error" } as const;

const sampleEvent = (
  overrides: Partial<DiagnosticEvent> = {},
): DiagnosticEvent =>
  ({
    schema_version: 1,
    run_id: runId,
    process_role: "cli",
    build_id: buildId,
    contract_id: contractId,
    category: { inventory_id: "C02", subtype: "list" },
    mode: "terminal",
    input_kind: "command",
    workload: "warm",
    sequence: 1,
    monotonic_ms: 10,
    clock_unit: "ms",
    trace_id: traceId,
    span_id: spanId,
    action_id: actionId,
    name: "ui.input.observed",
    ...overrides,
  }) as DiagnosticEvent;

const emptyStatus = {
  bytes: 0,
  queued_bytes: 0,
  batches: 0,
  admission_bytes: 0,
  loss: {
    dropped_batches: 0,
    dropped_events: 0,
    expired_events: 0,
    capacity_events: 0,
    storage_failures: 0,
    duplicate_batches: 0,
    admission_bytes: 0,
  },
};

it("narrows IncomingRecordingRun to client apps without engine, while keeping all apps on RecordedRun", () => {
  for (const app of ["cli", "electron", "macos"] as const) {
    const decoded = Schema.decodeUnknownSync(
      IncomingRecordingRun,
      strict,
    )({
      run_id: runId,
      app,
      build_id: buildId,
      contract_id: contractId,
      comparison,
    });
    expect(decoded.app).toBe(app);
  }
  expect(() =>
    Schema.decodeUnknownSync(
      IncomingRecordingRun,
      strict,
    )({
      run_id: runId,
      app: "server",
      build_id: buildId,
      contract_id: contractId,
    }),
  ).toThrow();
  expect(() =>
    Schema.decodeUnknownSync(
      IncomingRecordingRun,
      strict,
    )({
      run_id: runId,
      app: "cli",
      build_id: buildId,
      contract_id: contractId,
      engine,
    }),
  ).toThrow();

  const serverRun = Schema.decodeUnknownSync(
    RecordedRun,
    strict,
  )({
    run_id: runId,
    app: "server",
    build_id: buildId,
    contract_id: contractId,
    engine,
    admission: emptyRecordingAdmission(),
  });
  expect(serverRun.app).toBe("server");
  expect(serverRun.engine).toEqual(engine);
});

it("allows empty event batches only when admission marks the run incomplete (ADR-0020)", () => {
  const baseRun = {
    run_id: runId,
    app: "cli",
    build_id: buildId,
    contract_id: contractId,
  };
  expect(() =>
    Schema.decodeUnknownSync(
      IncomingRecordingBatch,
      strict,
    )({
      schema_version: 1,
      batch_id: batchId,
      run: baseRun,
      events: [],
    }),
  ).toThrow();
  expect(() =>
    Schema.decodeUnknownSync(
      IncomingRecordingBatch,
      strict,
    )({
      schema_version: 1,
      batch_id: batchId,
      run: { ...baseRun, admission: emptyRecordingAdmission() },
      events: [],
    }),
  ).toThrow();

  for (const admission of [
    { ...emptyRecordingAdmission(), incomplete: true },
    { ...emptyRecordingAdmission(), refused_batches: 1 },
    { ...emptyRecordingAdmission(), unadmitted_events: 2 },
    { ...emptyRecordingAdmission(), refused_batches: null },
  ]) {
    expect(admissionIncomplete(admission)).toBe(true);
    const decoded = Schema.decodeUnknownSync(
      IncomingRecordingBatch,
      strict,
    )({
      schema_version: 1,
      batch_id: batchId,
      run: { ...baseRun, admission },
      events: [],
    });
    expect(decoded.events).toEqual([]);
  }

  expect(() =>
    Schema.decodeUnknownSync(
      RecordedRecordingBatch,
      strict,
    )({
      schema_version: 1,
      batch_id: batchId,
      run: {
        ...baseRun,
        engine,
        admission: emptyRecordingAdmission(),
      },
      events: [],
    }),
  ).toThrow();
});

it("merges admission counts monotonically with null and incomplete dominance", () => {
  expect(emptyRecordingAdmission()).toEqual({
    schema_version: 1,
    policy: "whole_batch",
    refused_batches: 0,
    unadmitted_events: 0,
    incomplete: false,
  });
  expect(
    mergeRecordingAdmission(
      {
        schema_version: 1,
        policy: "whole_batch",
        refused_batches: 2,
        unadmitted_events: 5,
        incomplete: false,
      },
      {
        schema_version: 1,
        policy: "whole_batch",
        refused_batches: 1,
        unadmitted_events: 8,
        incomplete: true,
      },
    ),
  ).toEqual({
    schema_version: 1,
    policy: "whole_batch",
    refused_batches: 2,
    unadmitted_events: 8,
    incomplete: true,
  });
  expect(
    mergeRecordingAdmission(
      {
        schema_version: 1,
        policy: "whole_batch",
        refused_batches: null,
        unadmitted_events: 0,
        incomplete: false,
      },
      emptyRecordingAdmission(),
    ),
  ).toEqual({
    schema_version: 1,
    policy: "whole_batch",
    refused_batches: null,
    unadmitted_events: 0,
    incomplete: false,
  });
});

it("aligns RecordingStatus, RecordingReceipt, and RecordingExport with SQLite Q1/Q2/Q3 rulings", () => {
  expect(
    Schema.decodeUnknownSync(RecordingStatus, strict)(emptyStatus),
  ).toEqual(emptyStatus);
  expect(() =>
    Schema.decodeUnknownSync(
      RecordingStatus,
      strict,
    )({
      ...emptyStatus,
      segments: 0,
    }),
  ).toThrow();
  expect(() =>
    Schema.decodeUnknownSync(
      RecordingStatus,
      strict,
    )({
      ...emptyStatus,
      loss: { ...emptyStatus.loss, corrupt_segments: 0 },
    }),
  ).toThrow();

  for (const durability of ["validated", "stored"] as const) {
    const receipt = Schema.decodeUnknownSync(
      RecordingReceipt,
      strict,
    )({
      generated_at: now,
      accepted: true,
      durability,
      duplicate: false,
      dry_run: durability === "validated",
      events: 1,
      admission: emptyRecordingAdmission(),
      status: emptyStatus,
    });
    expect(receipt.durability).toBe(durability);
  }
  for (const invalid of [
    { accepted: false, durability: "dropped" },
    { accepted: true, durability: "queued" },
  ]) {
    expect(() =>
      Schema.decodeUnknownSync(
        RecordingReceipt,
        strict,
      )({
        generated_at: now,
        ...invalid,
        duplicate: false,
        dry_run: false,
        events: 1,
        admission: emptyRecordingAdmission(),
        status: emptyStatus,
      }),
    ).toThrow();
  }

  const batch = {
    schema_version: 1 as const,
    batch_id: batchId,
    run: {
      run_id: runId,
      app: "cli" as const,
      build_id: buildId,
      contract_id: contractId,
      engine,
      admission: emptyRecordingAdmission(),
    },
    events: [sampleEvent()],
  };
  const exported = Schema.decodeUnknownSync(
    RecordingExport,
    strict,
  )({
    generated_at: now,
    batches: [batch],
    next_cursor: 42,
    status: emptyStatus,
  });
  expect(exported.next_cursor).toBe(42);
  expect(() =>
    Schema.decodeUnknownSync(
      RecordingExport,
      strict,
    )({
      generated_at: now,
      batches: [batch],
      next_cursor: runId,
      status: emptyStatus,
    }),
  ).toThrow();
  expect(() =>
    Schema.decodeUnknownSync(
      RecordingExport,
      strict,
    )({
      generated_at: now,
      batches: [batch, batch],
      next_cursor: null,
      status: emptyStatus,
    }),
  ).toThrow();
});

it("validates RecordingRunList, RecordingShow, and RecordingCompare wire shapes", () => {
  const run = {
    run_id: runId,
    app: "electron" as const,
    build_id: buildId,
    contract_id: contractId,
    engine,
    comparison,
    admission: emptyRecordingAdmission(),
  };
  const list = Schema.decodeUnknownSync(
    RecordingRunList,
    strict,
  )({
    generated_at: now,
    runs: [{ run, events: 4, bytes: 1024, batches: 1 }],
    next_cursor: 100,
    status: emptyStatus,
  });
  expect(list.next_cursor).toBe(100);

  const row = Schema.decodeUnknownSync(
    RecordingSummaryRow,
    strict,
  )({
    process_role: "electron.renderer",
    category: { inventory_id: "I07", subtype: "task.selection.pointer" },
    mode: "full",
    input_kind: "pointer",
    workload: "warm",
    starts: 1,
    completed_samples: 1,
    by_outcome: {
      completed: 1,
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
    p50_ms: 8,
    p90_ms: 8,
    p99_ms: 8,
    max_ms: 8,
    by_20_ms: 1,
    by_300_ms: 1,
    fraction_by_20_ms: 1,
    fraction_by_300_ms: 1,
    oldest_incomplete_ms: null,
    evidence: "sparse",
  });
  const show = Schema.decodeUnknownSync(
    RecordingShow,
    strict,
  )({
    generated_at: now,
    run,
    summary: [row],
    omitted_groups: 0,
    clock_discontinuities: 0,
    sequence_gaps: 0,
    recovery_uncertain: false,
    unattributed_lost_starts: 0,
    status: emptyStatus,
  });
  expect(
    Schema.decodeUnknownSync(
      RecordingCompare,
      strict,
    )({
      generated_at: now,
      before: show,
      after: show,
      comparable: true,
    }).comparable,
  ).toBe(true);
});

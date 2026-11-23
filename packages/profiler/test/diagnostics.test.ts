import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  DiagnosticOperationType,
  DiagnosticProfiler,
  DiagnosticsSnapshot,
  diagnosticBuckets,
  diagnosticEncodedBytes,
  diagnosticOutcomeOrder,
  diagnosticsBudgetBytes,
  diagnosticsDetailBudgetBytes,
  diagnosticUnobserved,
} from "../src/index.ts";

const decode = Schema.decodeUnknownOption(DiagnosticsSnapshot);
const decodeProfiler = Schema.decodeUnknownOption(DiagnosticProfiler);
const encode = Schema.encodeSync(DiagnosticsSnapshot);
const runId = "11111111-1111-4111-8111-111111111111";
const at = "2026-11-21T12:00:00.000Z";

const profiler = (extra: Record<string, unknown> = {}) => ({
  schema_version: 2,
  run_id: runId,
  enabled: true,
  window_seconds: 300,
  finished: 12,
  loss: {
    dropped_batches: 0,
    dropped_events: 0,
    expired_events: 0,
    capacity_events: 0,
    storage_failures: 0,
    duplicate_batches: 0,
    admission_bytes: 0,
  },
  unit: "span",
  quantiles: "histogram_upper_bound",
  outcome_order: [...diagnosticOutcomeOrder],
  histogram: {
    upper_ms: [...diagnosticBuckets, null],
    counts: [0, 5, 4, 2, 1, 0, 0, 0, 0, 0, 0],
  },
  stages: [
    {
      key: "handler",
      finished: 12,
      p50_ms: 4,
      p90_ms: 8,
      p99_ms: 16,
      outcomes: diagnosticOutcomeOrder.map((_, index) =>
        index === 0 ? 12 : 0,
      ),
    },
  ],
  categories: [],
  slow: [{ stage: "handler", duration_ms: 31.5, outcome: "completed" }],
  budget_bytes: diagnosticsBudgetBytes,
  omitted: { stages: 0 },
  unobserved: [...diagnosticUnobserved],
  ...extra,
});

const snapshot = (extra: Record<string, unknown> = {}) => ({
  generated_at: at,
  poll_interval_ms: 1000,
  runtime: {
    version: "8cafdfc73ce7b04fddbab2391eee4a692f5e02e8",
    started_at: at,
    uptime_seconds: 12.5,
    memory_bytes: 123_456_789,
  },
  profiles: [{ id: "work", name: "Work" }],
  deleted_profiles: [],
  storage: {
    database_bytes: 4096,
    wal_bytes: 0,
    snapshot_bytes: 8192,
    external_id_tasks: 0,
    attachments: 0,
    attachment_store_bytes: 0,
    last_snapshot: null,
    restore_generation: "1",
    journal_pending: false,
    tables: [{ name: "tasks", count: 3 }],
    entities: [
      {
        profile: "work",
        tasks: 3,
        projects: 0,
        tags: 0,
        series: 0,
        occurrences: 0,
      },
    ],
  },
  operations: {
    total: 4,
    committed: 4,
    rejected: 0,
    window_seconds: 60,
    per_second: 0.05,
    samples: [0, 0.1],
    recent: [
      {
        seq: 4,
        type: "TaskCreated",
        profile: "work",
        outcome: "committed",
        time: at,
      },
    ],
  },
  clients: [
    {
      id: 1,
      profile: "work",
      kind: "electron",
      connected_since: at,
      last_event_id: null,
    },
  ],
  credentials: [
    {
      id: "c1",
      kind: "session",
      name: null,
      profile: null,
      scope: "read-write",
      created_at: at,
      expires_at: "2026-11-28T12:00:00.000Z",
      revoked_at: null,
      last_used_at: at,
    },
  ],
  errors: [
    {
      id: 1,
      time: at,
      code: "not_found",
      route: "GET /profiles/:profile/tasks/:task",
    },
  ],
  latency: {
    window_seconds: 300,
    capacity: 2048,
    routes: [
      { route: "GET /health", count: 3, p50_ms: 1, p95_ms: 2, p99_ms: 2 },
    ],
    samples: [1, 2, 1],
  },
  scheduler: {
    next_wake_at: at,
    pending_reminders: 1,
    last_reminder_fired: null,
  },
  omitted: {},
  ...extra,
});

it("decodes a whole snapshot and encodes it back unchanged", () => {
  const value = snapshot({ profiler: profiler() });
  const decoded = decode(value);
  expect(decoded._tag).toBe("Some");
  if (decoded._tag === "Some") expect(encode(decoded.value)).toEqual(value);
});

it("decodes a snapshot with no profiler object, as when the recorder cannot answer", () => {
  expect(decode(snapshot())._tag).toBe("Some");
});

it("refuses a snapshot that lacks a section or has the wrong poll interval, window or operation type", () => {
  for (const key of [
    "runtime",
    "profiles",
    "deleted_profiles",
    "storage",
    "operations",
    "clients",
    "credentials",
    "errors",
    "latency",
    "scheduler",
  ]) {
    const { [key]: _gone, ...rest } = snapshot() as Record<string, unknown>;
    expect(decode(rest)._tag, key).toBe("None");
  }
  expect(decode(snapshot({ poll_interval_ms: 500 }))._tag).toBe("None");
  const operations = snapshot().operations;
  expect(
    decode(snapshot({ operations: { ...operations, window_seconds: 30 } }))
      ._tag,
  ).toBe("None");
  expect(
    decode(
      snapshot({
        operations: {
          ...operations,
          recent: [{ ...operations.recent[0], type: "TaskInvented" }],
        },
      }),
    )._tag,
  ).toBe("None");
  const latency = snapshot().latency;
  expect(
    decode(snapshot({ latency: { ...latency, capacity: 100 } }))._tag,
  ).toBe("None");
});

it("names every kind of operation a row of the Operation log can be", () => {
  const known = [
    "TaskCreated",
    "TaskEdited",
    "TaskCompleted",
    "TaskPurged",
    "DependencyAdded",
    "AttachmentAdded",
    "AuthChanged",
    "AuthAttemptRejected",
    "ReminderFired",
    "DatabaseRestored",
    "ProfileDeleted",
    "ProfileDeletionRejected",
    "Unknown",
  ];
  for (const type of known)
    expect(Schema.is(DiagnosticOperationType)(type), type).toBe(true);
  expect(Schema.is(DiagnosticOperationType)("TaskAttemptRejected")).toBe(false);
  expect(Schema.is(DiagnosticOperationType)("")).toBe(false);
});

it("lets a client list its last event id as null, as a Patch client does, and as a string for a legacy stream", () => {
  const clients = snapshot().clients;
  expect(
    decode(snapshot({ clients: [{ ...clients[0], last_event_id: "42" }] }))
      ._tag,
  ).toBe("Some");
  expect(
    decode(snapshot({ clients: [{ ...clients[0], kind: "mobile" }] }))._tag,
  ).toBe("None");
  for (const kind of ["electron", "swiftui", "cli", "unknown"])
    expect(
      decode(snapshot({ clients: [{ ...clients[0], kind }] }))._tag,
      kind,
    ).toBe("Some");
});

it("holds a snapshot to 49,152 encoded bytes, and to 65,536 when it carries the detail sample", () => {
  expect(diagnosticsBudgetBytes).toBe(49_152);
  expect(diagnosticsDetailBudgetBytes).toBe(65_536);
  const tables = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      name: `table_${index}_${"x".repeat(40)}`,
      count: index,
    }));
  const storage = snapshot().storage;
  const withTables = (count: number) =>
    snapshot({ storage: { ...storage, tables: tables(count) } });
  // Grow the table list until the snapshot is just over the compact budget.
  let rows = 100;
  while (diagnosticEncodedBytes(withTables(rows)) <= diagnosticsBudgetBytes)
    rows += 25;
  const over = withTables(rows);
  const bytes = diagnosticEncodedBytes(over);
  expect(bytes).toBeGreaterThan(diagnosticsBudgetBytes);
  expect(bytes).toBeLessThan(diagnosticsDetailBudgetBytes);
  expect(decode(over)._tag).toBe("None");
  // With the detail sample the larger budget applies, so the same body fits.
  const sample = {
    schema_version: 1,
    run_id: runId,
    total_recent: 0,
    recent: [],
  };
  expect(
    decode({
      ...over,
      profiler: profiler({
        budget_bytes: diagnosticsDetailBudgetBytes,
        detail: sample,
      }),
    })._tag,
  ).toBe("Some");
  const huge = withTables(rows * 2);
  expect(
    decode({
      ...huge,
      profiler: profiler({
        budget_bytes: diagnosticsDetailBudgetBytes,
        detail: sample,
      }),
    })._tag,
  ).toBe("None");
});

it("measures the encoded size as pretty JSON with a closing newline", () => {
  expect(diagnosticEncodedBytes({ a: 1 })).toBe(
    `${JSON.stringify({ a: 1 }, null, 2)}\n`.length,
  );
  expect(diagnosticEncodedBytes({ naïve: "é" })).toBe(
    new TextEncoder().encode(JSON.stringify({ naïve: "é" }, null, 2)).length +
      1,
  );
});

it("keeps the profiler object to what a recorded Span can give, with the five candidate 15 keys gone", () => {
  for (const key of [
    "started",
    "unfinished",
    "active",
    "lost_starts",
    "deliveries",
  ])
    expect(Object.keys(DiagnosticProfiler.fields), key).not.toContain(key);
  for (const row of [...profiler().stages])
    expect(Object.keys(row)).not.toContain("started");
  expect(decodeProfiler(profiler())._tag).toBe("Some");
  expect(diagnosticOutcomeOrder).toHaveLength(11);
  expect(diagnosticBuckets).toHaveLength(10);
});

it("refuses a profiler object with the wrong window, the wrong histogram or outcome row length, or more than eight slow Spans", () => {
  expect(decodeProfiler(profiler({ window_seconds: 60 }))._tag).toBe("None");
  expect(
    decodeProfiler(
      profiler({
        histogram: { upper_ms: [1, 4, null], counts: [0, 0, 0] },
      }),
    )._tag,
  ).toBe("None");
  // Each of the two arrays must have a bucket for every upper edge and the open one.
  const full = Array.from({ length: diagnosticBuckets.length + 1 }, () => 0);
  expect(
    decodeProfiler(
      profiler({ histogram: { upper_ms: [1, 4, null], counts: full } }),
    )._tag,
  ).toBe("None");
  expect(
    decodeProfiler(
      profiler({
        histogram: { upper_ms: [...diagnosticBuckets, null], counts: [0, 0] },
      }),
    )._tag,
  ).toBe("None");
  const stage = profiler().stages[0];
  expect(
    decodeProfiler(profiler({ stages: [{ ...stage, outcomes: [1, 2, 3] }] }))
      ._tag,
  ).toBe("None");
  const slow = { stage: "handler", duration_ms: 31, outcome: "completed" };
  expect(
    decodeProfiler(profiler({ slow: Array.from({ length: 9 }, () => slow) }))
      ._tag,
  ).toBe("None");
  expect(
    decodeProfiler(profiler({ slow: Array.from({ length: 8 }, () => slow) }))
      ._tag,
  ).toBe("Some");
  const sample = { schema_version: 1, run_id: runId, total_recent: 40 };
  const span = { stage: "handler", duration_ms: 3, outcome: "completed" };
  expect(
    decodeProfiler(
      profiler({
        detail: { ...sample, recent: Array.from({ length: 33 }, () => span) },
      }),
    )._tag,
  ).toBe("None");
  expect(
    decodeProfiler(
      profiler({
        detail: { ...sample, recent: Array.from({ length: 32 }, () => span) },
      }),
    )._tag,
  ).toBe("Some");
});

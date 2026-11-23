import { Instant, ProfileId, SnapshotManifest } from "@todo/domain";
import { CredentialInfo } from "@todo/domain/credentials";
import { TaskMutationKind } from "@todo/domain/history";
import { Schema } from "effect";
import {
  diagnosticEncodedBytes,
  diagnosticsBudgetBytes,
  diagnosticsDetailBudgetBytes,
} from "./diagnostic-budget.ts";
import { DiagnosticStage } from "./span.ts";
import {
  DiagnosticActionId,
  DiagnosticCount,
  DiagnosticMetric,
  DiagnosticOutcome,
  DiagnosticRequestId,
  DiagnosticRunId,
  DiagnosticTraceId,
} from "./vocabulary.ts";

// The owner's Diagnostics snapshot, `GET /diagnostics` (M6-8 8b). The keys follow
// candidate 15 (`packages/domain/src/diagnostics.ts`) where the data has the same
// meaning; where it does not, the difference is in the 8b report.

export const DiagnosticOperationType = Schema.Union([
  TaskMutationKind,
  Schema.Literals([
    "AuthChanged",
    "AuthAttemptRejected",
    "ReminderFired",
    "DatabaseRestored",
    "ProfileDeleted",
    "ProfileDeletionRejected",
    "Unknown",
  ]),
]);
export const DiagnosticOperation = Schema.Struct({
  seq: DiagnosticCount,
  type: DiagnosticOperationType,
  profile: Schema.NullOr(ProfileId),
  outcome: Schema.Literals(["committed", "rejected"]),
  time: Schema.NullOr(Instant),
});
export const DiagnosticClient = Schema.Struct({
  id: DiagnosticCount,
  profile: ProfileId,
  kind: Schema.Literals(["electron", "swiftui", "cli", "unknown"]),
  connected_since: Instant,
  /** The legacy stream's last event id; null for a Patch client, whose Cursor is opaque. */
  last_event_id: Schema.NullOr(Schema.String),
});
export const DiagnosticLatency = Schema.Struct({
  route: Schema.String,
  count: DiagnosticCount,
  p50_ms: DiagnosticMetric,
  p95_ms: DiagnosticMetric,
  p99_ms: DiagnosticMetric,
});
export const DiagnosticError = Schema.Struct({
  id: DiagnosticCount,
  time: Instant,
  code: Schema.String,
  route: Schema.String,
});

/** The upper edges of the Span duration histogram, in milliseconds; the last bucket is open. */
export const diagnosticBuckets = [
  1, 4, 8, 16, 20, 50, 100, 300, 1000, 5000,
] as const;
/** The order of every `outcomes` array: the outcomes a Span can end in. */
export const diagnosticOutcomeOrder = DiagnosticOutcome.literals;

export const DiagnosticSpanSummary = Schema.Struct({
  key: Schema.String,
  finished: DiagnosticCount,
  p50_ms: Schema.NullOr(DiagnosticMetric),
  p90_ms: Schema.NullOr(DiagnosticMetric),
  p99_ms: Schema.NullOr(DiagnosticMetric),
  outcomes: Schema.Array(DiagnosticCount).check(
    Schema.isMinLength(diagnosticOutcomeOrder.length),
    Schema.isMaxLength(diagnosticOutcomeOrder.length),
  ),
});
export const DiagnosticSlowSpan = Schema.Struct({
  stage: DiagnosticStage,
  duration_ms: DiagnosticMetric,
  outcome: DiagnosticOutcome,
  request_id: Schema.optionalKey(DiagnosticRequestId),
});
export const DiagnosticRecordedSpan = Schema.Struct({
  stage: DiagnosticStage,
  duration_ms: DiagnosticMetric,
  outcome: DiagnosticOutcome,
  operation: Schema.optionalKey(Schema.String),
  trace_id: Schema.optionalKey(DiagnosticTraceId),
  request_id: Schema.optionalKey(DiagnosticRequestId),
  action_id: Schema.optionalKey(DiagnosticActionId),
});
/** The newest Spans the recorder holds for the current run, asked for with `?detail=true`. */
export const DiagnosticProfilerSample = Schema.Struct({
  schema_version: Schema.Literal(1),
  run_id: DiagnosticRunId,
  total_recent: DiagnosticCount,
  recent: Schema.Array(DiagnosticRecordedSpan).check(Schema.isMaxLength(32)),
});
export const DiagnosticLoss = Schema.Struct({
  dropped_batches: DiagnosticCount,
  dropped_events: DiagnosticCount,
  expired_events: DiagnosticCount,
  capacity_events: DiagnosticCount,
  storage_failures: DiagnosticCount,
  duplicate_batches: DiagnosticCount,
  admission_bytes: DiagnosticCount,
});

/**
 * What the recorder summarises of the server's current run over a window. A Span
 * is recorded when it finishes, so there is no started, unfinished, active,
 * lost-start or delivery count (candidate 15 had those; nothing here makes them).
 * Quantiles are upper bounds of the histogram bucket, not exact.
 */
export const DiagnosticProfiler = Schema.Struct({
  schema_version: Schema.Literal(2),
  run_id: DiagnosticRunId,
  enabled: Schema.Boolean,
  window_seconds: Schema.Literal(300),
  finished: DiagnosticCount,
  loss: DiagnosticLoss,
  unit: Schema.Literal("span"),
  quantiles: Schema.Literal("histogram_upper_bound"),
  outcome_order: Schema.Array(DiagnosticOutcome).check(
    Schema.isMinLength(diagnosticOutcomeOrder.length),
    Schema.isMaxLength(diagnosticOutcomeOrder.length),
  ),
  histogram: Schema.Struct({
    upper_ms: Schema.Array(Schema.NullOr(Schema.Finite)).check(
      Schema.isMinLength(diagnosticBuckets.length + 1),
      Schema.isMaxLength(diagnosticBuckets.length + 1),
    ),
    counts: Schema.Array(DiagnosticCount).check(
      Schema.isMinLength(diagnosticBuckets.length + 1),
      Schema.isMaxLength(diagnosticBuckets.length + 1),
    ),
  }),
  stages: Schema.Array(DiagnosticSpanSummary).check(Schema.isMaxLength(65)),
  categories: Schema.Array(DiagnosticSpanSummary).check(Schema.isMaxLength(65)),
  slow: Schema.Array(DiagnosticSlowSpan).check(Schema.isMaxLength(8)),
  budget_bytes: Schema.Literals([
    diagnosticsBudgetBytes,
    diagnosticsDetailBudgetBytes,
  ]),
  omitted: Schema.Record(Schema.String, DiagnosticCount),
  detail: Schema.optionalKey(DiagnosticProfilerSample),
  unobserved: Schema.Array(Schema.NonEmptyString).check(Schema.isMaxLength(32)),
});

/**
 * What no Span or counter measures yet, as of the Diagnostics that reads it. A
 * reader must not take an absent number for a fast one (ADR-0009: an unobserved
 * phase stays a gap, never an estimate).
 */
export const diagnosticUnobserved = [
  "socket_accept_to_entry",
  "entry",
  "writer_lock_wait",
  "response_handoff",
  "body_completion",
  "stream_delivery",
  "client_receipt",
  "cross_process_commit",
] as const;

export const DiagnosticsSnapshot = Schema.Struct({
  profiler: Schema.optionalKey(DiagnosticProfiler),
  generated_at: Instant,
  poll_interval_ms: Schema.Literal(1000),
  runtime: Schema.Struct({
    /** The build id, where candidate 15 wrote the constant "0.1.0". */
    version: Schema.String,
    started_at: Instant,
    uptime_seconds: DiagnosticMetric,
    memory_bytes: DiagnosticMetric,
  }),
  profiles: Schema.Array(Schema.Struct({ id: ProfileId, name: Schema.String })),
  deleted_profiles: Schema.Array(
    Schema.Struct({ id: ProfileId, name: Schema.String }),
  ),
  storage: Schema.Struct({
    database_bytes: DiagnosticMetric,
    wal_bytes: DiagnosticMetric,
    /** The Snapshot files' sizes added up; candidate 15 also added a table's bytes. */
    snapshot_bytes: DiagnosticMetric,
    external_id_tasks: DiagnosticMetric,
    attachments: DiagnosticMetric,
    attachment_store_bytes: DiagnosticMetric,
    last_snapshot: Schema.NullOr(
      Schema.Struct({
        id: SnapshotManifest.fields.id,
        created_at: SnapshotManifest.fields.created_at,
        seq: SnapshotManifest.fields.seq,
        size: SnapshotManifest.fields.size,
        schema_version: SnapshotManifest.fields.schema_version,
      }),
    ),
    restore_generation: Schema.String,
    /** A Purge committed and its Purged-id journal write failed, not yet rewritten. */
    journal_pending: Schema.Boolean,
    tables: Schema.Array(
      Schema.Struct({ name: Schema.String, count: DiagnosticMetric }),
    ),
    entities: Schema.Array(
      Schema.Struct({
        profile: ProfileId,
        tasks: DiagnosticMetric,
        projects: DiagnosticMetric,
        tags: DiagnosticMetric,
        series: DiagnosticMetric,
        occurrences: DiagnosticMetric,
      }),
    ),
  }),
  operations: Schema.Struct({
    total: DiagnosticMetric,
    committed: DiagnosticMetric,
    rejected: DiagnosticMetric,
    window_seconds: Schema.Literal(60),
    per_second: DiagnosticMetric,
    samples: Schema.Array(DiagnosticMetric),
    recent: Schema.Array(DiagnosticOperation),
  }),
  clients: Schema.Array(DiagnosticClient),
  credentials: Schema.Array(
    Schema.Struct({
      ...CredentialInfo.fields,
      last_used_at: Schema.NullOr(Instant),
    }),
  ),
  errors: Schema.Array(DiagnosticError),
  latency: Schema.Struct({
    window_seconds: Schema.Literal(300),
    capacity: Schema.Literal(2048),
    routes: Schema.Array(DiagnosticLatency),
    samples: Schema.Array(DiagnosticMetric),
  }),
  scheduler: Schema.Struct({
    next_wake_at: Schema.NullOr(Instant),
    pending_reminders: DiagnosticMetric,
    last_reminder_fired: Schema.NullOr(DiagnosticOperation),
  }),
  /**
   * How many rows each list left out to stay inside its byte budget, by list
   * name, and (as `<list>.important`) how many of those were slow, failed or
   * rejected. Candidate 15 kept these inside the profiler object only.
   */
  omitted: Schema.Record(Schema.String, DiagnosticCount),
})
  .check(
    Schema.makeFilter(
      (value) =>
        diagnosticEncodedBytes(value) <=
          (value.profiler?.detail
            ? diagnosticsDetailBudgetBytes
            : diagnosticsBudgetBytes) ||
        "Diagnostics exceeds its encoded byte budget",
    ),
  )
  .annotate({ identifier: "DiagnosticsSnapshot" });
export type DiagnosticsSnapshot = typeof DiagnosticsSnapshot.Type;
export type DiagnosticOperation = typeof DiagnosticOperation.Type;
export type DiagnosticClient = typeof DiagnosticClient.Type;
export type DiagnosticProfiler = typeof DiagnosticProfiler.Type;
export type DiagnosticProfilerSample = typeof DiagnosticProfilerSample.Type;
export type DiagnosticRecordedSpan = typeof DiagnosticRecordedSpan.Type;
export type DiagnosticSlowSpan = typeof DiagnosticSlowSpan.Type;
export type DiagnosticSpanSummary = typeof DiagnosticSpanSummary.Type;
export type DiagnosticLoss = typeof DiagnosticLoss.Type;

import { Instant } from "@todo/domain";
import { Schema } from "effect";
import { DiagnosticEvent } from "./diagnostic-event.ts";
import { DiagnosticLoss } from "./diagnostics.ts";
import { InteractionCategory } from "./interaction-categories.ts";
import {
  DiagnosticCount,
  DiagnosticMetric,
  DiagnosticProcessRole,
  DiagnosticRunId,
  DiagnosticRunIdentity,
  EngineMetadata,
  RenderStage,
} from "./vocabulary.ts";

/** Wire and storage quotas shared by the persistent recorder and HTTP profiler routes. */
export const recordingLimits = {
  batchBytes: 128 * 1024,
  batchEvents: 128,
  queueBytes: 1024 * 1024,
  pendingBatches: 1024,
  knownRuns: 5120,
  appBytes: 32 * 1024 * 1024,
  totalBytes: 256 * 1024 * 1024,
  retentionMs: 7 * 86_400_000,
  batches: 4096,
} as const;

export type RecordingLimits = {
  readonly [K in keyof typeof recordingLimits]: number;
};

/** Maximum rows returned by GET /diagnostics/profiler/runs. */
export const recordingRunListLimit = 100;

/** Maximum summary groups returned by GET /diagnostics/profiler/runs/:run and compare. */
export const recordingSummaryLimit = 256;

const sha256Hex = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));

/** Client apps permitted on untrusted POST /diagnostics/profiler/ingest (Q4 Option (b)). */
export const RecordingClientApp = Schema.Literals(["cli", "electron", "macos"]);
export type RecordingClientApp = typeof RecordingClientApp.Type;

/** All recording apps held in the persistent recorder, including the server's own run. */
export const RecordingApp = Schema.Literals([
  "server",
  "cli",
  "electron",
  "macos",
]);
export type RecordingApp = typeof RecordingApp.Type;

export const RecordingComparison = Schema.Struct({
  fixture_hash: sha256Hex,
  script_hash: sha256Hex,
  environment_hash: sha256Hex,
  configuration: Schema.Literals(["release", "debug", "unknown"]),
  render_stage: RenderStage,
  concurrency: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: 1024 }),
  ),
}).annotate({ identifier: "RecordingComparison" });
export type RecordingComparison = typeof RecordingComparison.Type;

export const RecordingAdmission = Schema.Struct({
  schema_version: Schema.Literal(1),
  policy: Schema.Literal("whole_batch"),
  refused_batches: Schema.NullOr(DiagnosticCount),
  unadmitted_events: Schema.NullOr(DiagnosticCount),
  incomplete: Schema.Boolean,
}).annotate({ identifier: "RecordingAdmission" });
export type RecordingAdmission = typeof RecordingAdmission.Type;

/** Fresh complete admission state before any refusal or expiry. */
export const emptyRecordingAdmission = (): RecordingAdmission => ({
  schema_version: 1,
  policy: "whole_batch",
  refused_batches: 0,
  unadmitted_events: 0,
  incomplete: false,
});

/** True whenever a run carries missing counts, refused batches, unadmitted events, or an incomplete mark. */
export const admissionIncomplete = (
  state: RecordingAdmission | undefined,
): boolean =>
  state !== undefined &&
  (state.incomplete ||
    state.refused_batches === null ||
    state.unadmitted_events === null ||
    state.refused_batches > 0 ||
    state.unadmitted_events > 0);

const maxNullableCount = (a: number | null, b: number | null): number | null =>
  a === null || b === null ? null : Math.max(a, b);

/** Monotonically merges stored and incoming whole-batch admission marks. */
export function mergeRecordingAdmission(
  a: RecordingAdmission = emptyRecordingAdmission(),
  b: RecordingAdmission = emptyRecordingAdmission(),
): RecordingAdmission {
  return {
    schema_version: 1,
    policy: "whole_batch",
    refused_batches: maxNullableCount(a.refused_batches, b.refused_batches),
    unadmitted_events: maxNullableCount(
      a.unadmitted_events,
      b.unadmitted_events,
    ),
    incomplete: a.incomplete || b.incomplete,
  };
}

const sharedRunFields = {
  run_id: DiagnosticRunId,
  build_id: DiagnosticRunIdentity.fields.build_id,
  contract_id: DiagnosticRunIdentity.fields.contract_id,
  comparison: Schema.optionalKey(RecordingComparison),
};

/**
 * Run descriptor accepted on untrusted POST /diagnostics/profiler/ingest: omits
 * server-stamped `engine` and narrows `app` to client apps (`Q4` Option (b)).
 */
export const IncomingRecordingRun = Schema.Struct({
  ...sharedRunFields,
  app: RecordingClientApp,
  admission: Schema.optionalKey(RecordingAdmission),
}).annotate({ identifier: "IncomingRecordingRun" });
export type IncomingRecordingRun = typeof IncomingRecordingRun.Type;

/** Run descriptor stored in the recorder and returned by read/export/show/compare routes. */
export const RecordedRun = Schema.Struct({
  ...sharedRunFields,
  app: RecordingApp,
  engine: EngineMetadata,
  admission: RecordingAdmission,
}).annotate({ identifier: "RecordedRun" });
export type RecordedRun = typeof RecordedRun.Type;

const batchEnvelopeFields = {
  schema_version: Schema.Literal(1),
  batch_id: DiagnosticRunId,
  events: Schema.Array(DiagnosticEvent).check(
    Schema.isMaxLength(recordingLimits.batchEvents),
  ),
};

/**
 * Wire payload accepted by POST /diagnostics/profiler/ingest. Allows empty
 * `events` only when `run.admission` already marks the run incomplete (ADR-0020).
 */
export const IncomingRecordingBatch = Schema.Struct({
  ...batchEnvelopeFields,
  run: IncomingRecordingRun,
})
  .check(
    Schema.makeFilter(
      (value) =>
        value.events.length > 0 ||
        admissionIncomplete(value.run.admission) ||
        "Empty recording batch requires an incomplete admission mark",
    ),
  )
  .annotate({ identifier: "IncomingRecordingBatch" });
export type IncomingRecordingBatch = typeof IncomingRecordingBatch.Type;

/** Stored batch returned inside GET /diagnostics/profiler/runs/:run/export. */
export const RecordedRecordingBatch = Schema.Struct({
  ...batchEnvelopeFields,
  run: RecordedRun,
})
  .check(
    Schema.makeFilter(
      (value) =>
        value.events.length > 0 ||
        admissionIncomplete(value.run.admission) ||
        "Empty recording batch requires an incomplete admission mark",
    ),
  )
  .annotate({ identifier: "RecordedRecordingBatch" });
export type RecordedRecordingBatch = typeof RecordedRecordingBatch.Type;

/**
 * Recorder storage status matching SQLite (`batches`) and M6-8b's `DiagnosticLoss`,
 * omitting candidate 15's dead segment-file counters (`Q3`).
 */
export const RecordingStatus = Schema.Struct({
  bytes: DiagnosticCount,
  queued_bytes: DiagnosticCount,
  batches: DiagnosticCount,
  loss: DiagnosticLoss,
  admission_bytes: DiagnosticCount,
}).annotate({ identifier: "RecordingStatus" });
export type RecordingStatus = typeof RecordingStatus.Type;

export const RecordingReceipt = Schema.Struct({
  generated_at: Instant,
  accepted: Schema.Literal(true),
  durability: Schema.Literals(["validated", "stored"]),
  duplicate: Schema.Boolean,
  dry_run: Schema.Boolean,
  events: DiagnosticCount,
  admission: RecordingAdmission,
  status: RecordingStatus,
}).annotate({ identifier: "RecordingReceipt" });
export type RecordingReceipt = typeof RecordingReceipt.Type;

export const RecordingRunItem = Schema.Struct({
  run: RecordedRun,
  events: DiagnosticCount,
  bytes: DiagnosticCount,
  batches: DiagnosticCount,
}).annotate({ identifier: "RecordingRunItem" });
export type RecordingRunItem = typeof RecordingRunItem.Type;

export const RecordingRunList = Schema.Struct({
  generated_at: Instant,
  runs: Schema.Array(RecordingRunItem).check(
    Schema.isMaxLength(recordingRunListLimit),
  ),
  next_cursor: Schema.NullOr(DiagnosticCount),
  status: RecordingStatus,
}).annotate({ identifier: "RecordingRunList" });
export type RecordingRunList = typeof RecordingRunList.Type;

export const RecordingExport = Schema.Struct({
  generated_at: Instant,
  batches: Schema.Array(RecordedRecordingBatch).check(Schema.isMaxLength(1)),
  next_cursor: Schema.NullOr(DiagnosticCount),
  status: RecordingStatus,
}).annotate({ identifier: "RecordingExport" });
export type RecordingExport = typeof RecordingExport.Type;

export const RecordingOutcomes = Schema.Struct({
  completed: DiagnosticCount,
  pending: DiagnosticCount,
  superseded: DiagnosticCount,
  refused: DiagnosticCount,
  conflicted: DiagnosticCount,
  failed: DiagnosticCount,
  cancelled: DiagnosticCount,
  unavailable: DiagnosticCount,
  crashed: DiagnosticCount,
  timed_out: DiagnosticCount,
  lost: DiagnosticCount,
}).annotate({ identifier: "RecordingOutcomes" });
export type RecordingOutcomes = typeof RecordingOutcomes.Type;

export const DiagnosticEvidenceTier = Schema.Literals([
  "incomplete",
  "unproven",
  "sparse",
  "complete",
]);
export type DiagnosticEvidenceTier = typeof DiagnosticEvidenceTier.Type;

export const RecordingSummaryRow = Schema.Struct({
  process_role: DiagnosticProcessRole,
  category: InteractionCategory,
  mode: DiagnosticRunIdentity.fields.mode,
  input_kind: DiagnosticRunIdentity.fields.input_kind,
  workload: DiagnosticRunIdentity.fields.workload,
  starts: DiagnosticCount,
  completed_samples: DiagnosticCount,
  by_outcome: RecordingOutcomes,
  p50_ms: Schema.NullOr(DiagnosticMetric),
  p90_ms: Schema.NullOr(DiagnosticMetric),
  p99_ms: Schema.NullOr(DiagnosticMetric),
  max_ms: Schema.NullOr(DiagnosticMetric),
  by_20_ms: DiagnosticCount,
  by_300_ms: DiagnosticCount,
  fraction_by_20_ms: Schema.NullOr(DiagnosticMetric),
  fraction_by_300_ms: Schema.NullOr(DiagnosticMetric),
  oldest_incomplete_ms: Schema.NullOr(DiagnosticMetric),
  evidence: DiagnosticEvidenceTier,
}).annotate({ identifier: "RecordingSummaryRow" });
export type RecordingSummaryRow = typeof RecordingSummaryRow.Type;

export const RecordingShow = Schema.Struct({
  generated_at: Instant,
  run: RecordedRun,
  summary: Schema.Array(RecordingSummaryRow).check(
    Schema.isMaxLength(recordingSummaryLimit),
  ),
  omitted_groups: DiagnosticCount,
  clock_discontinuities: DiagnosticCount,
  sequence_gaps: DiagnosticCount,
  recovery_uncertain: Schema.Boolean,
  unattributed_lost_starts: DiagnosticCount,
  status: RecordingStatus,
}).annotate({ identifier: "RecordingShow" });
export type RecordingShow = typeof RecordingShow.Type;

export const RecordingCompare = Schema.Struct({
  generated_at: Instant,
  before: RecordingShow,
  after: RecordingShow,
  comparable: Schema.Literal(true),
}).annotate({ identifier: "RecordingCompare" });
export type RecordingCompare = typeof RecordingCompare.Type;

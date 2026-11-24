import { Schema } from "effect";
import { budgetTargets } from "./budget.ts";
import type { DiagnosticEvent } from "./diagnostic-event.ts";
import type { DiagnosticLoss } from "./diagnostics.ts";
import {
  admissionIncomplete,
  type DiagnosticEvidenceTier,
  type RecordingAdmission,
  type RecordingApp,
  type RecordingOutcomes,
} from "./recording-schemas.ts";
import {
  recordingClockDiscontinuities,
  recordingSequenceGaps,
  uniqueRecordingEvents,
} from "./recording-summary.ts";
import {
  DiagnosticJobOperation,
  DiagnosticServerOperation,
} from "./vocabulary.ts";

export type ServerOperationKey = DiagnosticServerOperation | "unknown";
export type ServerJobKey = typeof DiagnosticJobOperation.Type | "unknown";

export interface ServerSpanSummaryRow {
  readonly process_role: "server" | "scheduler";
  readonly stage: string;
  readonly operation: ServerOperationKey;
  readonly starts: number;
  readonly completed_samples: number;
  readonly by_outcome: RecordingOutcomes;
  readonly p50_ms: number | null;
  readonly p90_ms: number | null;
  readonly p99_ms: number | null;
  readonly max_ms: number | null;
  readonly by_20_ms: number;
  readonly by_300_ms: number;
  readonly fraction_by_20_ms: number | null;
  readonly fraction_by_300_ms: number | null;
  readonly evidence: DiagnosticEvidenceTier;
}

export interface ServerJobSummaryRow {
  readonly operation: ServerJobKey;
  readonly passes: number;
  readonly completed_samples: number;
  readonly by_outcome: RecordingOutcomes;
  readonly last_outcome: keyof RecordingOutcomes | null;
  readonly last_error: string | null;
  readonly p50_ms: number | null;
  readonly p90_ms: number | null;
  readonly p99_ms: number | null;
  readonly max_ms: number | null;
  readonly evidence: DiagnosticEvidenceTier;
}

export interface StreamDeliverySummary {
  readonly commit_seen: number;
  readonly transport_handoff: number;
  readonly unhanded_frames: number;
  readonly total_bytes: number;
  readonly unique_receipts: number;
}

export interface ServerRunSummary {
  readonly routes: readonly ServerSpanSummaryRow[];
  readonly phases: readonly ServerSpanSummaryRow[];
  readonly jobs: readonly ServerJobSummaryRow[];
  readonly scheduler_phases: readonly ServerSpanSummaryRow[];
  readonly stream_delivery: StreamDeliverySummary;
  readonly clock_discontinuities: number;
  readonly sequence_gaps: number;
  readonly recovery_uncertain: boolean;
  readonly unattributed_lost_starts: number;
  readonly loss_incomplete: boolean;
  readonly incomplete: boolean;
}

export interface ServerSummaryOptions {
  readonly app?: RecordingApp;
  readonly recovered?: boolean;
  readonly admission?: RecordingAdmission;
  readonly loss?: DiagnosticLoss;
}

type SpanFinishedEvent = Extract<DiagnosticEvent, { name: "span.finished" }>;

const isDiagnosticOperation = Schema.is(DiagnosticServerOperation);
const isDiagnosticJobOperation = Schema.is(DiagnosticJobOperation);
const metadataString = (
  metadata: SpanFinishedEvent["metadata"],
  field: "operation" | "error",
): string | undefined => {
  if (
    typeof metadata !== "object" ||
    metadata === null ||
    !(field in metadata)
  ) {
    return undefined;
  }
  const value = Reflect.get(metadata, field);
  return typeof value === "string" ? value : undefined;
};
const renderedOutcomes = new Set<keyof RecordingOutcomes>([
  "completed",
  "refused",
  "conflicted",
  "failed",
]);
const unfinishedOutcomes = new Set<keyof RecordingOutcomes>([
  "pending",
  "superseded",
  "cancelled",
  "unavailable",
  "crashed",
  "timed_out",
  "lost",
]);

const quantile = (sorted: readonly number[], q: number) =>
  sorted[Math.ceil(sorted.length * q) - 1] ?? null;

const emptyOutcomes = (): {
  -readonly [K in keyof RecordingOutcomes]: number;
} => ({
  completed: 0,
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
});

function hasCleanTermination(
  events: readonly DiagnosticEvent[],
  role: "server" | "scheduler",
) {
  return events.some(
    (event) =>
      event.process_role === role &&
      event.name === "process.terminated" &&
      event.reason === "clean",
  );
}

function summarizeSpanGroup(
  process_role: "server" | "scheduler",
  stage: string,
  operation: ServerOperationKey,
  spans: readonly SpanFinishedEvent[],
  runIncomplete: boolean,
  clockDiscontinuous: boolean,
): ServerSpanSummaryRow {
  const by_outcome = emptyOutcomes();
  const durations: number[] = [];
  let by_20_ms = 0;
  let by_300_ms = 0;
  let groupUnfinished = false;
  let groupUnproven = false;

  for (const span of spans) {
    const outcome = span.outcome as keyof RecordingOutcomes;
    by_outcome[outcome] = (by_outcome[outcome] ?? 0) + 1;
    if (renderedOutcomes.has(outcome)) {
      durations.push(span.duration_ms);
    }
    if (unfinishedOutcomes.has(outcome)) {
      groupUnfinished = true;
    } else if (outcome === "failed") {
      groupUnproven = true;
    } else if (!clockDiscontinuous) {
      if (span.duration_ms <= budgetTargets.median_ms) by_20_ms++;
      if (span.duration_ms <= budgetTargets.p99_ms) by_300_ms++;
    }
  }

  durations.sort((a, b) => a - b);
  const starts = spans.length;
  const incomplete = runIncomplete || groupUnfinished;
  const evidence: DiagnosticEvidenceTier = incomplete
    ? "incomplete"
    : groupUnproven
      ? "unproven"
      : starts < 1000
        ? "sparse"
        : "complete";

  return {
    process_role,
    stage,
    operation,
    starts,
    completed_samples: durations.length,
    by_outcome,
    p50_ms: quantile(durations, 0.5),
    p90_ms: quantile(durations, 0.9),
    p99_ms: quantile(durations, 0.99),
    max_ms: durations.at(-1) ?? null,
    by_20_ms,
    by_300_ms,
    fraction_by_20_ms: incomplete || starts === 0 ? null : by_20_ms / starts,
    fraction_by_300_ms: incomplete || starts === 0 ? null : by_300_ms / starts,
    evidence,
  };
}

/**
 * Summarizes persistent-recorder `server` and `scheduler` events per route
 * operation, per stage phase, per background job, and for `stream.delivery`,
 * applying nearest-rank quantiles, `20 ms / 300 ms` objectives, client-isolated
 * trailing-loss incompleteness (`Q2a`), and `DiagnosticEvidenceTier`.
 */
export function summarizeServerSpans(
  input: readonly DiagnosticEvent[],
  options?: ServerSummaryOptions,
): ServerRunSummary {
  const events = uniqueRecordingEvents(input);
  const clock_discontinuities = recordingClockDiscontinuities(events);
  const sequence_gaps = recordingSequenceGaps(events);
  const roles = new Set<"server" | "scheduler">();
  for (const event of events) {
    if (event.process_role === "server" || event.process_role === "scheduler") {
      roles.add(event.process_role);
    }
  }
  const recovery_uncertain =
    Boolean(options?.recovered) &&
    [...roles].some((role) => !hasCleanTermination(events, role));
  const unattributed_lost_starts = events.reduce(
    (sum, event) =>
      sum +
      (event.name === "recording.loss" &&
      event.category.inventory_id === "unknown"
        ? event.lost_starts
        : 0),
    0,
  );
  // Q2a: trailing queue/worker loss degrades `server` runs without tainting
  // isolated imported client (`cli` / `electron` / `macos`) runs.
  const loss_incomplete =
    (options?.app ?? "server") === "server" &&
    options?.loss !== undefined &&
    (options.loss.dropped_batches > 0 ||
      options.loss.dropped_events > 0 ||
      options.loss.storage_failures > 0);
  const incomplete =
    clock_discontinuities > 0 ||
    sequence_gaps > 0 ||
    recovery_uncertain ||
    unattributed_lost_starts > 0 ||
    admissionIncomplete(options?.admission) ||
    loss_incomplete;

  const serverPhaseGroups = new Map<
    string,
    { stage: string; operation: ServerOperationKey; spans: SpanFinishedEvent[] }
  >();
  const schedulerPhaseGroups = new Map<
    string,
    { stage: string; operation: ServerOperationKey; spans: SpanFinishedEvent[] }
  >();

  const seenFrames = new Set<string>();
  const handedFrames = new Set<string>();
  const receipts = new Set<string>();
  let commit_seen = 0;
  let transport_handoff = 0;
  let total_bytes = 0;

  for (const event of [...events].sort((a, b) => a.sequence - b.sequence)) {
    if (event.name === "stream.delivery") {
      const frameKey = `${event.stream_id}:${event.frame_id}`;
      receipts.add(event.commit_receipt);
      if (event.stage === "commit_seen") {
        commit_seen++;
        seenFrames.add(frameKey);
      } else {
        transport_handoff++;
        handedFrames.add(frameKey);
        total_bytes += event.bytes ?? 0;
      }
      continue;
    }
    if (event.name !== "span.finished") continue;
    if (event.process_role !== "server" && event.process_role !== "scheduler") {
      continue;
    }
    const rawOperation = metadataString(event.metadata, "operation");
    const operation: ServerOperationKey = isDiagnosticOperation(rawOperation)
      ? rawOperation
      : "unknown";
    const key = `${event.stage}\0${operation}`;
    const targetMap =
      event.process_role === "server"
        ? serverPhaseGroups
        : schedulerPhaseGroups;
    let group = targetMap.get(key);
    if (!group) {
      group = { stage: event.stage, operation, spans: [] };
      targetMap.set(key, group);
    }
    group.spans.push(event);
  }

  const phases = [...serverPhaseGroups.values()]
    .map((group) =>
      summarizeSpanGroup(
        "server",
        group.stage,
        group.operation,
        group.spans,
        incomplete,
        clock_discontinuities > 0,
      ),
    )
    .sort(
      (a, b) =>
        a.operation.localeCompare(b.operation) ||
        a.stage.localeCompare(b.stage),
    );

  const routes = phases.filter((row) => row.stage === "entry");

  const scheduler_phases = [...schedulerPhaseGroups.values()]
    .map((group) =>
      summarizeSpanGroup(
        "scheduler",
        group.stage,
        group.operation,
        group.spans,
        incomplete,
        clock_discontinuities > 0,
      ),
    )
    .sort(
      (a, b) =>
        a.operation.localeCompare(b.operation) ||
        a.stage.localeCompare(b.stage),
    );

  const jobs: ServerJobSummaryRow[] = [...schedulerPhaseGroups.values()]
    .filter((group) => group.stage === "job")
    .map((group) => {
      const spanSummary = summarizeSpanGroup(
        "scheduler",
        group.stage,
        group.operation,
        group.spans,
        incomplete,
        clock_discontinuities > 0,
      );
      const lastSpan = group.spans.at(-1);
      const jobKey: ServerJobKey = isDiagnosticJobOperation(group.operation)
        ? group.operation
        : "unknown";
      return {
        operation: jobKey,
        passes: spanSummary.starts,
        completed_samples: spanSummary.completed_samples,
        by_outcome: spanSummary.by_outcome,
        last_outcome: lastSpan
          ? (lastSpan.outcome as keyof RecordingOutcomes)
          : null,
        last_error: lastSpan
          ? (metadataString(lastSpan.metadata, "error") ?? null)
          : null,
        p50_ms: spanSummary.p50_ms,
        p90_ms: spanSummary.p90_ms,
        p99_ms: spanSummary.p99_ms,
        max_ms: spanSummary.max_ms,
        evidence: spanSummary.evidence,
      };
    })
    .sort((a, b) => a.operation.localeCompare(b.operation));

  let unhanded_frames = 0;
  for (const frameKey of seenFrames) {
    if (!handedFrames.has(frameKey)) unhanded_frames++;
  }

  return {
    routes,
    phases,
    jobs,
    scheduler_phases,
    stream_delivery: {
      commit_seen,
      transport_handoff,
      unhanded_frames,
      total_bytes,
      unique_receipts: receipts.size,
    },
    clock_discontinuities,
    sequence_gaps,
    recovery_uncertain,
    unattributed_lost_starts,
    loss_incomplete,
    incomplete,
  };
}

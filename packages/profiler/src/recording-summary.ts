import { Schema } from "effect";
import {
  type DiagnosticObservation,
  type InteractionSummary,
  summarizeInteractions,
} from "./budget.ts";
import type { DiagnosticEvent } from "./diagnostic-event.ts";
import type { InteractionCategory } from "./interaction-categories.ts";
import {
  type RecordingComparisonRefusalReason,
  RecordingRefusal,
} from "./recording-refusals.ts";
import {
  admissionIncomplete,
  type RecordingAdmission,
  type RecordingApp,
  type RecordingComparison,
  RecordingSummaryRow,
  recordingSummaryLimit,
} from "./recording-schemas.ts";

const scopeKey = (event: DiagnosticEvent) =>
  `${event.run_id}:${event.process_role}`;

const actionScopeKey = (event: DiagnosticEvent) =>
  `${scopeKey(event)}:${event.action_id}`;

const actionPhaseEvents = new Set<DiagnosticEvent["name"]>([
  "ui.input.observed",
  "ui.action.started",
  "ui.action.ended",
  "ui.result.committed",
]);

const renderedOutcomes = new Set([
  "completed",
  "refused",
  "conflicted",
  "failed",
]);

const unfinishedOutcomes = new Set([
  "failed",
  "refused",
  "conflicted",
  "pending",
  "superseded",
  "cancelled",
  "unavailable",
  "crashed",
  "timed_out",
  "lost",
]);

/** Stable per-event identity key `(run_id, process_role, sequence)`. */
export const recordingEventKey = (event: DiagnosticEvent) =>
  `${event.run_id}:${event.process_role}:${event.sequence}`;

/** Canonical JSON representation with sorted object keys for duplicate detection. */
export const recordingEventContent = (event: DiagnosticEvent) =>
  JSON.stringify(event, (_key, value: unknown) =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, Reflect.get(value, key)]),
        )
      : value,
  );

/**
 * Deduplicates identical events while refusing conflicting payloads at the
 * same `(run_id, process_role, sequence)` or duplicate action lifecycle phases.
 */
export function uniqueRecordingEvents(
  events: readonly DiagnosticEvent[],
): DiagnosticEvent[] {
  const phases = new Set<string>();
  const seen = new Map<string, string>();
  const unique: DiagnosticEvent[] = [];
  for (const event of events) {
    const key = recordingEventKey(event);
    const content = recordingEventContent(event);
    const previous = seen.get(key);
    if (previous !== undefined && previous !== content)
      throw new RecordingRefusal("sequence_conflict");
    if (previous === undefined) {
      if (event.action_id && actionPhaseEvents.has(event.name)) {
        const phase = `${event.run_id}:${event.process_role}:${event.action_id}:${event.name}`;
        if (phases.has(phase)) throw new RecordingRefusal("action_conflict");
        phases.add(phase);
      }
      seen.set(key, content);
      unique.push(event);
    }
  }
  return unique;
}

function groupByRun(events: readonly DiagnosticEvent[]) {
  const groups = new Map<string, DiagnosticEvent[]>();
  for (const event of events) {
    const group = groups.get(event.run_id);
    if (group) group.push(event);
    else groups.set(event.run_id, [event]);
  }
  return groups;
}

function observationScope(
  event: DiagnosticEvent,
  category: typeof InteractionCategory.Type,
) {
  return {
    run_id: event.run_id,
    process_role: event.process_role,
    build_id: event.build_id,
    contract_id: event.contract_id,
    ...(event.engine ? { engine: event.engine } : {}),
    mode: event.mode,
    input_kind: event.input_kind,
    workload: event.workload,
    category,
  };
}

function isInteractionCategory(
  category: DiagnosticEvent["category"],
): category is typeof InteractionCategory.Type {
  return category.inventory_id !== "unknown";
}

/** Counts backward `monotonic_ms` jumps per `(run_id, process_role)` ordered by sequence. */
export function recordingClockDiscontinuities(
  events: readonly DiagnosticEvent[],
): number {
  const clocks = new Map<string, number>();
  let discontinuities = 0;
  for (const event of [...events].sort((a, b) => a.sequence - b.sequence)) {
    const s = scopeKey(event);
    const last = clocks.get(s);
    if (last !== undefined && event.monotonic_ms < last) discontinuities++;
    clocks.set(s, event.monotonic_ms);
  }
  return discontinuities;
}

/** Counts missing sequence numbers per `(run_id, process_role)` starting from sequence `1`. */
export function recordingSequenceGaps(
  events: readonly DiagnosticEvent[],
): number {
  const sequences = new Map<string, number>();
  let gaps = 0;
  for (const event of [...events].sort((a, b) => a.sequence - b.sequence)) {
    const s = scopeKey(event);
    const last = sequences.get(s);
    gaps += Math.max(0, event.sequence - (last === undefined ? 1 : last + 1));
    sequences.set(s, event.sequence);
  }
  return gaps;
}

/** Builds rendered and unfinished interaction observations from raw recording events. */
export function recordingObservations(
  input: readonly DiagnosticEvent[],
): DiagnosticObservation[] {
  const events = uniqueRecordingEvents(input);
  const unknownClocks = new Set(
    [...groupByRun(events)]
      .filter(([, group]) => recordingClockDiscontinuities(group) > 0)
      .map(([id]) => id),
  );
  const actions = new Map<
    string,
    { start: DiagnosticEvent; end?: DiagnosticEvent }
  >();
  const losses: DiagnosticObservation[] = [];
  const latest = new Map<string, number>();
  const crashed = new Set<string>();

  for (const event of [...events].sort((a, b) => a.sequence - b.sequence)) {
    const s = scopeKey(event);
    latest.set(s, Math.max(latest.get(s) ?? 0, event.monotonic_ms));
    if (event.name === "process.terminated" && event.reason === "crashed")
      crashed.add(s);
    if (
      event.action_id &&
      (event.name === "ui.action.started" ||
        event.name === "ui.input.observed") &&
      !actions.has(actionScopeKey(event))
    )
      actions.set(actionScopeKey(event), { start: event });
    if (
      event.action_id &&
      (event.name === "ui.result.committed" || event.name === "ui.action.ended")
    ) {
      const actionKey = actionScopeKey(event);
      const action = actions.get(actionKey);
      if (action && action.end?.name !== "ui.result.committed")
        action.end = event;
      else if (!action) actions.set(actionKey, { start: event, end: event });
    }
    if (
      event.name === "recording.loss" &&
      event.lost_starts > 0 &&
      isInteractionCategory(event.category)
    ) {
      losses.push({
        ...observationScope(event, event.category),
        kind: "unfinished",
        outcome: "lost",
        count: event.lost_starts,
        age_ms: null,
      });
    }
  }

  const result: DiagnosticObservation[] = [...losses];
  for (const { start, end } of actions.values()) {
    if (!isInteractionCategory(start.category)) continue;
    const base = observationScope(start, start.category);
    if (
      end?.name === "ui.result.committed" &&
      renderedOutcomes.has(end.outcome)
    ) {
      result.push({
        ...base,
        kind: "rendered",
        outcome: end.outcome as
          | "completed"
          | "refused"
          | "conflicted"
          | "failed",
        duration_ms: end.duration_ms,
        correct:
          end.correct &&
          !unknownClocks.has(start.run_id) &&
          (start.name === "ui.input.observed" ||
            start.name === "ui.action.started"),
        render_stage: end.render_stage,
      });
    } else {
      const rawOutcome =
        end?.name === "ui.action.ended"
          ? end.outcome
          : crashed.has(scopeKey(start))
            ? "crashed"
            : "pending";
      const outcome = (
        unfinishedOutcomes.has(rawOutcome) ? rawOutcome : "pending"
      ) as Extract<DiagnosticObservation, { kind: "unfinished" }>["outcome"];
      result.push({
        ...base,
        kind: "unfinished",
        outcome,
        count: 1,
        age_ms: unknownClocks.has(start.run_id)
          ? null
          : Math.max(
              0,
              (latest.get(scopeKey(start)) ?? start.monotonic_ms) -
                start.monotonic_ms,
            ),
      });
    }
  }
  return result;
}

const decodeEvidence = Schema.decodeUnknownSync(
  RecordingSummaryRow.fields.evidence,
);

function toSummaryRow(
  row: InteractionSummary,
  incomplete: boolean,
): RecordingSummaryRow {
  const {
    run_id: _runId,
    build_id: _buildId,
    contract_id: _contractId,
    evidence,
    ...rest
  } = row;
  return incomplete
    ? {
        ...rest,
        evidence: "incomplete",
        fraction_by_20_ms: null,
        fraction_by_300_ms: null,
      }
    : {
        ...rest,
        evidence: decodeEvidence(evidence),
      };
}

function analyzeRun(
  events: readonly DiagnosticEvent[],
  recovered: boolean,
  admission: RecordingAdmission | undefined,
) {
  const clock_discontinuities = recordingClockDiscontinuities(events);
  const sequence_gaps = recordingSequenceGaps(events);
  const roles = new Set(events.map(scopeKey));
  const recovery_uncertain =
    recovered &&
    [...roles].some(
      (role) =>
        !events.some(
          (event) =>
            scopeKey(event) === role &&
            event.name === "process.terminated" &&
            event.reason === "clean",
        ),
    );
  const unattributed_lost_starts = events.reduce(
    (sum, event) =>
      sum +
      (event.name === "recording.loss" &&
      event.category.inventory_id === "unknown"
        ? event.lost_starts
        : 0),
    0,
  );
  const incomplete =
    clock_discontinuities > 0 ||
    sequence_gaps > 0 ||
    recovery_uncertain ||
    unattributed_lost_starts > 0 ||
    admissionIncomplete(admission);

  // `cli.diagnostics.legacy-terminal-markers`: summarize under policy `"any"`
  // so legacy CLI/UI cross-markers count as completed with exact duration.
  const summary = summarizeInteractions(
    recordingObservations(events),
    "any",
  ).map((row) => toSummaryRow(row, incomplete));

  return {
    clock_discontinuities,
    sequence_gaps,
    recovery_uncertain,
    unattributed_lost_starts,
    summary,
  };
}

/** Analysis output of `analyzeRecording` before summary group capping. */
export interface RecordingAnalysis {
  readonly clock_discontinuities: number;
  readonly sequence_gaps: number;
  readonly recovery_uncertain: boolean;
  readonly unattributed_lost_starts: number;
  readonly summary: readonly RecordingSummaryRow[];
}

/**
 * Analyzes events grouped by run id, computing clock discontinuities, sequence
 * gaps, recovery uncertainty, unattributed lost starts, and summary rows.
 */
export function analyzeRecording(
  events: readonly DiagnosticEvent[],
  recovered = false,
  admissions: ReadonlyMap<string, RecordingAdmission> = new Map(),
): RecordingAnalysis {
  const analyses = [...groupByRun(uniqueRecordingEvents(events)).values()].map(
    (group) =>
      analyzeRun(group, recovered, admissions.get(group[0]?.run_id ?? "")),
  );
  return {
    clock_discontinuities: analyses.reduce(
      (n, analysis) => n + analysis.clock_discontinuities,
      0,
    ),
    sequence_gaps: analyses.reduce(
      (n, analysis) => n + analysis.sequence_gaps,
      0,
    ),
    recovery_uncertain: analyses.some(
      (analysis) => analysis.recovery_uncertain,
    ),
    unattributed_lost_starts: analyses.reduce(
      (n, analysis) => n + analysis.unattributed_lost_starts,
      0,
    ),
    summary: analyses.flatMap((analysis) => analysis.summary),
  };
}

/** Bounds summary rows to the wire cap (`256`) and reports `omitted_groups`. */
export function capRecordingSummary(
  rows: readonly RecordingSummaryRow[],
  limit = recordingSummaryLimit,
) {
  return {
    summary: rows.slice(0, limit),
    omitted_groups: Math.max(0, rows.length - limit),
  };
}

/** Convenience helper returning only the flat summary rows of a recording. */
export function summarizeRecording(
  events: readonly DiagnosticEvent[],
  admissions: ReadonlyMap<string, RecordingAdmission> = new Map(),
): readonly RecordingSummaryRow[] {
  return analyzeRecording(events, false, admissions).summary;
}

/** Structural subset of run metadata required for comparability validation. */
export interface ComparableRunDescriptor {
  readonly app: RecordingApp;
  readonly build_id: string;
  readonly contract_id: string;
  readonly comparison?: RecordingComparison | undefined;
  readonly admission?: RecordingAdmission | undefined;
}

/**
 * Returns the typed refusal reason when two runs are not valid A/B comparison
 * inputs, or `undefined` when they share app, contract, buildable metadata, and
 * full comparison conditions.
 */
export function recordingComparisonRefusal(
  before: ComparableRunDescriptor,
  after: ComparableRunDescriptor,
): RecordingComparisonRefusalReason | undefined {
  if (
    admissionIncomplete(before.admission) ||
    admissionIncomplete(after.admission)
  )
    return "incomplete_run";
  const a = before.comparison;
  const b = after.comparison;
  if (!a || !b) return "missing_comparison";
  if (before.build_id === "dev" || after.build_id === "dev")
    return "unknown_build";
  if (before.contract_id === "unknown" || after.contract_id === "unknown")
    return "unknown_contract";
  if (a.configuration === "unknown" || b.configuration === "unknown")
    return "unknown_configuration";
  if (
    [a.render_stage, b.render_stage].some(
      (stage) => stage === "unknown" || stage === "unavailable",
    )
  )
    return "unknown_render_stage";
  if (before.app !== after.app) return "app_mismatch";
  if (before.contract_id !== after.contract_id) return "contract_mismatch";
  if (a.fixture_hash !== b.fixture_hash) return "fixture_mismatch";
  if (a.script_hash !== b.script_hash) return "script_mismatch";
  if (a.environment_hash !== b.environment_hash) return "environment_mismatch";
  if (a.configuration !== b.configuration) return "configuration_mismatch";
  if (a.render_stage !== b.render_stage) return "render_stage_mismatch";
  if (a.concurrency !== b.concurrency) return "concurrency_mismatch";
  return undefined;
}

export const recordingsComparable = (
  before: ComparableRunDescriptor,
  after: ComparableRunDescriptor,
): boolean => recordingComparisonRefusal(before, after) === undefined;

import { Option, Schema } from "effect";
import { diagnosticsBudgetBytes } from "./diagnostic-budget.ts";
import {
  type DiagnosticLoss,
  DiagnosticProfiler,
  DiagnosticProfilerSample,
  type DiagnosticSpanSummary,
  diagnosticBuckets,
  diagnosticOutcomeOrder,
  diagnosticUnobserved,
} from "./diagnostics.ts";

/** How many distinct stages, or categories, get a row of their own; the rest are `unknown`. */
export const spanSummaryKeyLimit = 64;
/** A finished Span this slow, in milliseconds, or one that did not complete, is important. */
export const slowSpanMs = 20;
/** How many slow Spans the profiler object lists. */
export const slowSpanLimit = 8;
/** How many recent Spans the detail sample lists. */
export const recentSpanLimit = 32;
/** The look-back of the profiler object, in milliseconds. */
export const profilerWindowMs = 300_000;

/**
 * The finished Spans of one run in a window, counted: how many had this stage,
 * category and outcome and fell in this bucket of the duration histogram
 * (`bucket` is the index into the upper bounds, the last being open). The
 * recorder counts in SQL, so a poll never reads a Span out.
 */
export interface SpanTally {
  readonly stage: string;
  readonly category: string;
  readonly outcome: string;
  readonly bucket: number;
  readonly count: number;
}

/** What the recorder says of one run's window. */
export interface WindowSummary {
  readonly tallies: readonly SpanTally[];
  /** The newest slow or not completed Spans, oldest first, at most eight. */
  readonly slow: readonly {
    readonly stage: string;
    readonly duration_ms: number;
    readonly outcome: string;
    readonly request_id?: string;
  }[];
  /** How many slow or not completed Spans the window holds. */
  readonly slowTotal: number;
  readonly loss: { -readonly [K in keyof DiagnosticLoss]: DiagnosticLoss[K] };
}

export interface RecentSpans {
  /** How many finished Spans the window holds. */
  readonly total: number;
  /** At most `limit` Spans, the important ones first, then the newest, listed newest first. */
  readonly spans: readonly {
    readonly stage: string;
    readonly duration_ms: number;
    readonly outcome: string;
    readonly operation?: string;
    readonly trace_id?: string;
    readonly request_id?: string;
    readonly action_id?: string;
  }[];
}

const emptyState = () => ({
  finished: 0,
  buckets: Array<number>(diagnosticBuckets.length + 1).fill(0),
  outcomes: Array<number>(diagnosticOutcomeOrder.length).fill(0),
});
type State = ReturnType<typeof emptyState>;

/**
 * The upper bound of the bucket that holds the `fraction` quantile: the first
 * bucket at which the running count reaches `ceil(finished * fraction)`; null
 * when there is none, or the quantile is in the open last bucket. Candidate 15
 * `diagnostic-summary.ts:57-68`.
 */
export function histogramQuantile(
  buckets: readonly number[],
  finished: number,
  fraction: number,
): number | null {
  if (!finished) return null;
  let count = 0;
  for (let index = 0; index < buckets.length; index++) {
    count += buckets[index] ?? 0;
    if (count >= Math.ceil(finished * fraction))
      return diagnosticBuckets[index] ?? null;
  }
  return null;
}

const project = (key: string, state: State): DiagnosticSpanSummary => ({
  key,
  finished: state.finished,
  p50_ms: histogramQuantile(state.buckets, state.finished, 0.5),
  p90_ms: histogramQuantile(state.buckets, state.finished, 0.9),
  p99_ms: histogramQuantile(state.buckets, state.finished, 0.99),
  outcomes: [...state.outcomes],
});

function summaries(
  tallies: readonly SpanTally[],
  keyOf: (tally: SpanTally) => string,
) {
  const states = new Map<string, State>();
  for (const tally of tallies) {
    const key = keyOf(tally);
    const accepted =
      states.has(key) || states.size < spanSummaryKeyLimit ? key : "unknown";
    let state = states.get(accepted);
    if (!state) {
      state = emptyState();
      states.set(accepted, state);
    }
    state.finished += tally.count;
    state.buckets[tally.bucket] =
      (state.buckets[tally.bucket] ?? 0) + tally.count;
    const outcome = diagnosticOutcomeOrder.indexOf(
      tally.outcome as (typeof diagnosticOutcomeOrder)[number],
    );
    state.outcomes[outcome] = (state.outcomes[outcome] ?? 0) + tally.count;
  }
  return [...states]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, state]) => project(key, state));
}

const decodeProfiler = Schema.decodeUnknownOption(DiagnosticProfiler);
const decodeSample = Schema.decodeUnknownOption(DiagnosticProfilerSample);

/**
 * The `profiler` object of Diagnostics from what the recorder counted for the
 * server's own run over its last five minutes: every finished Span in a
 * histogram, a row per stage and per category, and the slow ones. Spans are
 * recorded when they finish, so nothing here counts a started or unfinished
 * Span. Undefined when the recorder gave something the schema does not know,
 * so a bad row costs the profiler object and not the whole read.
 */
export function buildProfiler(
  runId: string,
  summary: WindowSummary,
  enabled = true,
): DiagnosticProfiler | undefined {
  const rows = summary.tallies.filter(
    (tally) =>
      tally.bucket >= 0 &&
      tally.bucket <= diagnosticBuckets.length &&
      (diagnosticOutcomeOrder as readonly string[]).includes(tally.outcome),
  );
  const counts = Array<number>(diagnosticBuckets.length + 1).fill(0);
  let finished = 0;
  for (const tally of rows) {
    counts[tally.bucket] = (counts[tally.bucket] ?? 0) + tally.count;
    finished += tally.count;
  }
  const slow = summary.slow.slice(-slowSpanLimit);
  const unlisted = Math.max(0, summary.slowTotal - slow.length);
  return Option.getOrUndefined(
    decodeProfiler({
      schema_version: 2,
      run_id: runId,
      enabled,
      window_seconds: 300,
      finished,
      loss: summary.loss,
      unit: "span",
      quantiles: "histogram_upper_bound",
      outcome_order: [...diagnosticOutcomeOrder],
      histogram: { upper_ms: [...diagnosticBuckets, null], counts },
      stages: summaries(rows, ({ stage }) => stage),
      categories: summaries(rows, ({ category }) => category),
      slow,
      budget_bytes: diagnosticsBudgetBytes,
      omitted: { slow: unlisted, "slow.important": unlisted },
      unobserved: [...diagnosticUnobserved],
    }),
  );
}

/**
 * The detail sample from the recorder's recent Spans: schema version, run and
 * how many Spans the window holds. Undefined when the recorder gave something
 * the schema does not know.
 */
export function buildProfilerSample(
  runId: string,
  recent: RecentSpans,
): DiagnosticProfilerSample | undefined {
  return Option.getOrUndefined(
    decodeSample({
      schema_version: 1,
      run_id: runId,
      total_recent: recent.total,
      recent: recent.spans.slice(0, recentSpanLimit),
    }),
  );
}

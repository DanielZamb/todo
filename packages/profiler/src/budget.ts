import { Schema } from "effect";
import {
  InteractionCategory,
  interactionCategories,
} from "./interaction-categories.ts";
import {
  DiagnosticMetric,
  DiagnosticRunIdentity,
  RenderStage,
} from "./vocabulary.ts";

export const budgetTargets = { median_ms: 20, p99_ms: 300 } as const;

export const interactionBudgets = interactionCategories.flatMap(
  ({ id, subtypes }) =>
    subtypes.map(
      (subtype) =>
        ({
          inventory_id: id,
          subtype,
          endpoint: id.startsWith("C") ? "stdout_drain" : "rendered_result",
          ...budgetTargets,
        }) as const,
    ),
);

const observationScope = {
  ...DiagnosticRunIdentity.fields,
  category: InteractionCategory,
};
const renderedOutcome = Schema.Literals([
  "completed",
  "refused",
  "conflicted",
  "failed",
]);
export const DiagnosticObservation = Schema.Union([
  Schema.Struct({
    ...observationScope,
    kind: Schema.Literal("rendered"),
    outcome: renderedOutcome,
    duration_ms: DiagnosticMetric,
    correct: Schema.Boolean,
    render_stage: RenderStage,
  }),
  Schema.Struct({
    ...observationScope,
    kind: Schema.Literal("unfinished"),
    outcome: Schema.Literals([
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
    ]),
    age_ms: Schema.NullOr(DiagnosticMetric),
    count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  }),
]);
export type DiagnosticObservation = typeof DiagnosticObservation.Type;
const decodeObservation = Schema.decodeUnknownOption(DiagnosticObservation, {
  onExcessProperty: "error",
});
export const decodeInteractionObservation = (input: unknown) =>
  decodeObservation(input);
const quantile = (sorted: readonly number[], q: number) =>
  sorted[Math.ceil(sorted.length * q) - 1] ?? null;
export type MarkerPolicy = "any" | "category";
type ObservationGroup = [DiagnosticObservation, ...DiagnosticObservation[]];

function summarizeGroup(samples: ObservationGroup, markerPolicy: MarkerPolicy) {
  const [first] = samples;
  const by_outcome = {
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
  };
  const durations: number[] = [];
  let by_20_ms = 0,
    by_300_ms = 0,
    starts = 0,
    oldest_incomplete_ms: number | null = null;
  let mismatched_markers = 0;
  let unfinished = false,
    unproven = false;
  for (const sample of samples) {
    const count = sample.kind === "rendered" ? 1 : sample.count;
    starts += count;
    by_outcome[sample.outcome] += count;
    if (sample.kind === "rendered") {
      const renderedResult =
        sample.render_stage === "layout_complete" ||
        sample.render_stage === "paint_opportunity" ||
        sample.render_stage === "presented_frame";
      const drain = sample.render_stage === "stdout_drain";
      const anyMarker = renderedResult || drain;
      const categoryMarker = sample.category.inventory_id.startsWith("C")
        ? drain
        : renderedResult;
      const accepted = markerPolicy === "any" ? anyMarker : categoryMarker;
      if (markerPolicy === "any" || accepted)
        durations.push(sample.duration_ms);
      if (anyMarker && !accepted) mismatched_markers++;
      if (sample.outcome === "failed" || !sample.correct || !accepted)
        unproven = true;
      else {
        if (sample.duration_ms <= budgetTargets.median_ms) by_20_ms++;
        if (sample.duration_ms <= budgetTargets.p99_ms) by_300_ms++;
      }
    } else {
      unfinished = true;
      if (sample.age_ms !== null)
        oldest_incomplete_ms = Math.max(
          oldest_incomplete_ms ?? 0,
          sample.age_ms,
        );
    }
  }
  durations.sort((a, b) => a - b);
  const summary = {
    run_id: first.run_id,
    process_role: first.process_role,
    build_id: first.build_id,
    contract_id: first.contract_id,
    category: first.category,
    mode: first.mode,
    input_kind: first.input_kind,
    workload: first.workload,
    starts,
    completed_samples: durations.length,
    by_outcome,
    p50_ms: quantile(durations, 0.5),
    p90_ms: quantile(durations, 0.9),
    p99_ms: quantile(durations, 0.99),
    max_ms: durations.at(-1) ?? null,
    by_20_ms,
    by_300_ms,
    fraction_by_20_ms: by_20_ms / starts,
    fraction_by_300_ms: by_300_ms / starts,
    oldest_incomplete_ms,
    evidence: unfinished
      ? "incomplete"
      : unproven
        ? "unproven"
        : starts < 1000
          ? "sparse"
          : "complete",
  };
  return { summary, mismatched_markers };
}

export type InteractionSummary = ReturnType<typeof summarizeGroup>["summary"];
export type BudgetSummary = InteractionSummary & {
  readonly mismatched_markers: number;
};

export function summarizeInteractions(
  observations: readonly DiagnosticObservation[],
  markerPolicy: "any",
): InteractionSummary[];
export function summarizeInteractions(
  observations: readonly DiagnosticObservation[],
  markerPolicy: "category",
): BudgetSummary[];
export function summarizeInteractions(
  observations: readonly DiagnosticObservation[],
  markerPolicy: MarkerPolicy,
): InteractionSummary[] | BudgetSummary[] {
  const groups = new Map<string, ObservationGroup>();
  for (const sample of observations) {
    const key = JSON.stringify([
      sample.run_id,
      sample.process_role,
      sample.build_id,
      sample.contract_id,
      sample.category.inventory_id,
      sample.category.subtype,
      sample.mode,
      sample.input_kind,
      sample.workload,
    ]);
    const group = groups.get(key);
    if (group) group.push(sample);
    else groups.set(key, [sample]);
  }
  return [...groups.values()].map((samples) => {
    const { summary, mismatched_markers } = summarizeGroup(
      samples,
      markerPolicy,
    );
    return markerPolicy === "category"
      ? { ...summary, mismatched_markers }
      : summary;
  });
}

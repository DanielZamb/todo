import { Schema } from "effect";
import {
  CarriedSpanStage,
  DiagnosticMetadata,
  DiagnosticMetric,
  DiagnosticOutcome,
  EngineMetadata,
} from "./vocabulary.ts";
import { WalCheckpointMetadata, WalPhase, WalPhaseMetadata } from "./wal.ts";

const engineLoad = Schema.Literal("engine_load");
const walCheckpoint = Schema.Literal("wal.checkpoint");
const phaseStage = Schema.Literals([
  ...CarriedSpanStage.literals,
  "sync_bootstrap",
  "sync_patch",
  "sync_reset",
  "server_start",
]);

export const DiagnosticStage = Schema.Literals([
  ...phaseStage.literals,
  engineLoad.literal,
  ...WalPhase.literals,
  walCheckpoint.literal,
]);

const SpanInterval = Schema.Struct({
  start_ms: DiagnosticMetric,
  duration_ms: DiagnosticMetric,
});
type SpanInterval = typeof SpanInterval.Type;

const carriedTiming = {
  ...SpanInterval.fields,
  start_ms: Schema.optionalKey(DiagnosticMetric),
  outcome: DiagnosticOutcome,
};

export const EngineLoadSpan = Schema.Struct({
  stage: engineLoad,
  ...SpanInterval.fields,
  outcome: Schema.Literal("completed"),
  metadata: EngineMetadata,
});
export type EngineLoadSpan = typeof EngineLoadSpan.Type;

export const SpanSample = Schema.Union([
  Schema.Struct({
    stage: phaseStage,
    ...carriedTiming,
    metadata: Schema.optionalKey(DiagnosticMetadata),
  }),
  EngineLoadSpan,
  Schema.Struct({
    stage: WalPhase,
    ...SpanInterval.fields,
    outcome: DiagnosticOutcome,
    metadata: WalPhaseMetadata,
  }),
  Schema.Struct({
    stage: walCheckpoint,
    ...SpanInterval.fields,
    outcome: DiagnosticOutcome,
    metadata: WalCheckpointMetadata,
  }),
]);
export type SpanSample = typeof SpanSample.Type;

const decodeSample = Schema.decodeUnknownOption(SpanSample, {
  onExcessProperty: "error",
});
export const decodeSpanSample = (input: unknown) => decodeSample(input);

const decodeInterval = Schema.decodeUnknownOption(SpanInterval);

/** Measure successful synchronous work. Clock and observer failures leave gaps. */
export function measureSpan<A>(
  work: () => A,
  observe: (interval: SpanInterval, result: A) => void,
  now: () => number = () => performance.now(),
): A {
  let start_ms: number;
  try {
    start_ms = now();
  } catch {
    return work();
  }
  const result = work();
  try {
    const interval = decodeInterval({
      start_ms,
      duration_ms: now() - start_ms,
    });
    if (interval._tag === "Some") observe(interval.value, result);
  } catch {
    // The work has already returned; a diagnostic failure cannot replace it.
  }
  return result;
}

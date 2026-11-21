import {
  decodeSpanSample,
  type EngineLoadSpan,
  measureSpan,
} from "@todo/profiler";
import { loadPackagedEngine } from "@todo/store";

export function initializeEngine(): {
  engine: ReturnType<typeof loadPackagedEngine>;
  engineSpan: EngineLoadSpan | null;
} {
  let engineSpan: EngineLoadSpan | null = null;
  const engine = measureSpan(loadPackagedEngine, (interval, identity) => {
    const sample = decodeSpanSample({
      stage: "engine_load",
      ...interval,
      outcome: "completed",
      metadata: identity,
    });
    if (sample._tag === "Some" && sample.value.stage === "engine_load") {
      engineSpan = sample.value;
    }
  });
  return { engine, engineSpan };
}

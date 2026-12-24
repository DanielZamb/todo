export type StageTiming = {
  readonly start_ms: number;
  readonly duration_ms: number;
  readonly outcome: "completed" | "failed";
};

/**
 * One timing for a step repeated inside a request. A search prepares every
 * field of every Task: a Span for each made recording a search cost ten times
 * the search. The start is the first step's and the duration is their sum, so
 * the time between steps is not counted.
 */
export function stageTotal() {
  let start_ms: number | undefined;
  let duration_ms = 0;
  let outcome: StageTiming["outcome"] = "completed";
  return {
    measure<A>(run: () => A): A {
      const started = performance.now();
      start_ms ??= started;
      let finished = false;
      try {
        const result = run();
        finished = true;
        return result;
      } finally {
        if (!finished) outcome = "failed";
        duration_ms += performance.now() - started;
      }
    },
    /** Undefined when the step never ran. */
    timing(): StageTiming | undefined {
      return start_ms === undefined
        ? undefined
        : { start_ms, duration_ms, outcome };
    },
  };
}

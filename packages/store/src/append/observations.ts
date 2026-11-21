import { measureSpan, type SpanSample } from "@todo/profiler";

type AppendSpan = Pick<SpanSample, "start_ms" | "duration_ms"> & {
  readonly stage: "domain" | "projection";
  readonly outcome: "completed" | "conflicted" | "refused" | "failed";
};
export type AppendObserver = (sample: AppendSpan) => void;

export function appendObservations(observe: AppendObserver | undefined) {
  const samples: AppendSpan[] = [];
  return {
    phase<A>(
      stage: AppendSpan["stage"],
      run: () => A,
      outcome: (value: A) => AppendSpan["outcome"],
    ): A {
      if (!observe) return run();
      const result = measureSpan(
        () => {
          try {
            return { kind: "value", value: run() } as const;
          } catch (cause) {
            return { kind: "failure", cause } as const;
          }
        },
        (interval, result) =>
          samples.push({
            ...interval,
            stage,
            outcome: result.kind === "value" ? outcome(result.value) : "failed",
          }),
      );
      if (result.kind === "failure") throw result.cause;
      return result.value;
    },
    deliver() {
      if (!observe) return;
      for (const sample of samples) {
        try {
          const result: unknown = observe(sample);
          if (result instanceof Promise) void result.catch(() => undefined);
        } catch {
          // A diagnostic observer cannot change a transaction outcome.
        }
      }
    },
  };
}

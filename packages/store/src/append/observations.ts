import { measureSpan, type SpanSample } from "@todo/profiler";

type AppendSpan = Pick<SpanSample, "start_ms" | "duration_ms"> & {
  readonly outcome: "completed" | "conflicted" | "refused" | "failed";
} & (
    | { readonly stage: "domain" | "projection" }
    | {
        readonly stage: "graph";
        readonly metadata: {
          readonly operation: "tasks.write";
          readonly statement: "store.graph";
        };
      }
  );
export type AppendObserver = (sample: AppendSpan) => void;
export type AppendObservations = ReturnType<typeof appendObservations>;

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
        (interval, result) => {
          const timed = {
            ...interval,
            outcome:
              result.kind === "value"
                ? outcome(result.value)
                : ("failed" as const),
          };
          samples.push(
            stage === "graph"
              ? {
                  ...timed,
                  stage,
                  metadata: {
                    operation: "tasks.write",
                    statement: "store.graph",
                  },
                }
              : { ...timed, stage },
          );
        },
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

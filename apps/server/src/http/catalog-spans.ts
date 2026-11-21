import { taskSearchExecution } from "@todo/domain";
import type { HttpSpans } from "./tracing.ts";

type Operation = "reads.catalog" | "reads.view";
type Phase =
  | "domain"
  | "graph"
  | "projection"
  | "search_evaluation"
  | "search_preparation"
  | "task_materialization";

export function catalogSpans(spans: HttpSpans, operation: Operation) {
  const execution = taskSearchExecution();
  function measure<A>(stage: Phase, run: () => A) {
    const start_ms = performance.now();
    let outcome: "completed" | "failed" = "failed";
    try {
      const result = run();
      outcome = "completed";
      return result;
    } finally {
      spans.observe({
        stage,
        start_ms,
        outcome,
        duration_ms: performance.now() - start_ms,
        metadata: { operation },
      });
      if (stage === "search_evaluation") meter();
    }
  }
  function meter() {
    const start_ms = performance.now();
    const work_units = execution.work.units;
    spans.observe({
      stage: "search_meter",
      start_ms,
      outcome: "completed",
      duration_ms: performance.now() - start_ms,
      metadata: { operation, work_units },
    });
  }
  return {
    measure,
    search: {
      work: execution.work,
      *prepare(text: string) {
        return measure("search_preparation", () => {
          const preparation = execution.prepare(text);
          let step = preparation.next();
          while (!step.done) step = preparation.next();
          return step.value;
        });
      },
    },
  };
}

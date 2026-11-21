import { randomUUID } from "node:crypto";
import { channel } from "node:diagnostics_channel";
import type { RequestTrace, SpanObserver } from "@todo/client-core";
import {
  type CarriedSpanStage,
  DiagnosticActionId,
  DiagnosticRequestId,
  DiagnosticTraceId,
  decodeSpanSample,
} from "@todo/profiler";

const spans = channel("todo.cli.span");

export function cliTrace() {
  const trace_id = DiagnosticTraceId.make(randomUUID());
  const action_id = DiagnosticActionId.make(randomUUID());
  const observe: SpanObserver = (span, joins) => {
    spans.publish({ span, trace: joins });
  };
  return {
    observe,
    request(): { trace: RequestTrace } {
      return {
        trace: {
          trace_id,
          action_id,
          request_id: DiagnosticRequestId.make(randomUUID()),
        },
      };
    },
    start(stage: typeof CarriedSpanStage.Type) {
      const start_ms = performance.now();
      return (outcome: "completed" | "failed") => {
        const result = decodeSpanSample({
          stage,
          start_ms,
          duration_ms: performance.now() - start_ms,
          outcome,
        });
        if (result._tag === "Some")
          observe(result.value, { trace_id, action_id });
      };
    },
  };
}

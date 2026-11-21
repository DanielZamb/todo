import {
  type DiagnosticActionId,
  type DiagnosticRequestId,
  type DiagnosticTraceId,
  decodeSpanSample,
  type SpanSample,
  traceHeaders,
} from "@todo/profiler";

export type RequestTrace = {
  readonly trace_id: typeof DiagnosticTraceId.Type;
  readonly request_id?: typeof DiagnosticRequestId.Type;
  readonly action_id?: typeof DiagnosticActionId.Type;
};

export type SpanObserver = (
  sample: SpanSample,
  trace: RequestTrace | undefined,
) => void;

export type RequestOptions = {
  readonly signal?: AbortSignal;
  readonly trace?: RequestTrace;
};

export function setTraceHeaders(
  headers: Headers,
  trace: RequestTrace | undefined,
) {
  if (!trace) return;
  headers.set(traceHeaders.trace, trace.trace_id);
  if (trace.request_id) headers.set(traceHeaders.request, trace.request_id);
  if (trace.action_id) headers.set(traceHeaders.action, trace.action_id);
}

type ClientSpanStage =
  | "response_handoff"
  | "body_completion"
  | "decode"
  | "ipc"
  | "sync_bootstrap"
  | "sync_patch"
  | "sync_reset";
type Outcome = "completed" | "failed";

export function startSpan(
  observer: SpanObserver | undefined,
  trace: RequestTrace | undefined,
  stage: ClientSpanStage,
  signal?: AbortSignal,
) {
  let start: number | undefined;
  try {
    if (observer) start = performance.now();
  } catch {
    // An unavailable clock leaves a gap in the observation.
  }
  return (
    outcome: Outcome,
    metadata?: { readonly reset_reason: import("@todo/contract").ResetReason },
  ) => {
    if (!observer || start === undefined) return;
    try {
      const sample = decodeSpanSample({
        stage,
        start_ms: start,
        duration_ms: performance.now() - start,
        outcome: signal?.aborted ? "cancelled" : outcome,
        ...(metadata === undefined ? {} : { metadata }),
      });
      if (sample._tag === "Some") observer(sample.value, trace);
    } catch {
      // A diagnostic observer cannot affect transport.
    }
  };
}

export async function observeAsync<A>(
  work: () => Promise<A>,
  finish: (outcome: Outcome) => void,
): Promise<A> {
  let outcome: Outcome = "failed";
  try {
    const value = await work();
    outcome = "completed";
    return value;
  } finally {
    finish(outcome);
  }
}

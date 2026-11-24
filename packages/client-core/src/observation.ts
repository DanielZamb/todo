import {
  type DiagnosticActionId,
  type DiagnosticEventOf,
  type DiagnosticMetadata,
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

/**
 * What a request tells the Diagnostics of its own journey, without the run's envelope (the profiler adds it): it started, its headers
 * arrived, it finished, and its body decoded. Only a request that carries a `request_id` has any (`request-events.ts`).
 */
export type RequestEvent =
  | Pick<DiagnosticEventOf<"request.started">, "name" | "method" | "operation">
  | Pick<
      DiagnosticEventOf<"request.headers">,
      "name" | "duration_ms" | "status"
    >
  | Pick<
      DiagnosticEventOf<"request.finished">,
      "name" | "duration_ms" | "outcome"
    >
  | Pick<DiagnosticEventOf<"decode.finished">, "name" | "duration_ms">;

export type RequestObserver = (
  event: RequestEvent,
  trace: RequestTrace,
) => void;

export type RequestOptions = {
  readonly signal?: AbortSignal;
  readonly trace?: RequestTrace;
  /** Bypass the default Bun host's connection pool for this request. */
  readonly freshConnection?: true;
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
  | "domain"
  | "graph"
  | "ipc"
  | "search_evaluation"
  | "search_preparation"
  | "sync_bootstrap"
  | "sync_patch"
  | "sync_reset";
type Outcome = "completed" | "failed" | "refused";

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
  return (outcome: Outcome, metadata?: typeof DiagnosticMetadata.Type) => {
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

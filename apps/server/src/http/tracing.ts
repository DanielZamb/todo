import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import {
  type DiagnosticActionId,
  type DiagnosticRequestId,
  type DiagnosticRouteOperation,
  type DiagnosticTraceId,
  decodeSpanSample,
  type ObservedServerTimings,
  readTraceJoins,
  type SpanSample,
  serverTiming,
  traceHeaders,
} from "@todo/profiler";
import type { StorageObservation } from "@todo/store";
import { Effect, Exit, type Schema } from "effect";
import { HttpEffect, HttpServerResponse } from "effect/http";
import { serverRouteOperation } from "./route-operation.ts";

export type DependencyOperation =
  | "tasks.depend"
  | "tasks.undepend"
  | "tasks.batchDepend"
  | "tasks.graph";

export type RecurrenceOperation =
  | "tasks.createSeries"
  | "tasks.editSeries"
  | "tasks.setRecurrence"
  | "tasks.skipOccurrence";

export type AttachmentOperation =
  | "tasks.attach"
  | "tasks.detach"
  | "tasks.labelAttachment"
  | "tasks.uploadAttachment"
  | "tasks.attachmentImage"
  | "tasks.attachMany";
type TaskOperation = typeof DiagnosticRouteOperation.Type;
type TraceRole = "server" | "scheduler";

type RequestTrace = {
  readonly role: TraceRole;
  readonly joins: {
    readonly trace_id: typeof DiagnosticTraceId.Type;
    readonly request_id?: typeof DiagnosticRequestId.Type;
    readonly action_id?: typeof DiagnosticActionId.Type;
  };
  readonly durations: { -readonly [K in keyof ObservedServerTimings]: number };
  ownerBearer: boolean;
  authentication: "unknown" | "verified" | "refused";
  taskOperation?: TaskOperation;
  taskOutcome?: "refused" | "failed";
};
const traces = new AsyncLocalStorage<RequestTrace>();

const pathnameOf = (url: string) => new URL(url, "http://127.0.0.1").pathname;

export const traceRequest = (
  request: Request,
  run: () => Promise<Response>,
) => {
  if (traces.getStore()?.role === "server") return run();
  const parsed = readTraceJoins(request.headers);
  const trace_id =
    parsed.trace_id ?? (randomUUID() as typeof DiagnosticTraceId.Type);
  const request_id =
    parsed.request_id ?? (randomUUID() as typeof DiagnosticRequestId.Type);
  return traces.run(
    {
      role: "server",
      joins: {
        trace_id,
        request_id,
        ...(parsed.action_id ? { action_id: parsed.action_id } : {}),
      },
      durations: {},
      ownerBearer: false,
      authentication: "unknown",
      taskOperation: serverRouteOperation(
        request.method,
        pathnameOf(request.url),
      ),
    },
    run,
  );
};

export function traceJob<A>(run: () => A): A {
  return traces.run(
    {
      role: "scheduler",
      joins: {
        trace_id: randomUUID() as typeof DiagnosticTraceId.Type,
      },
      durations: {},
      ownerBearer: false,
      authentication: "unknown",
    },
    run,
  );
}

export function currentRequestId(): string | undefined {
  return traces.getStore()?.joins.request_id;
}

export function currentTraceJoins(): ReturnType<typeof readTraceJoins> {
  const joins = traces.getStore()?.joins;
  if (!joins) return {};
  return {
    trace_id: joins.trace_id,
    ...(joins.request_id ? { request_id: joins.request_id } : {}),
    ...(joins.action_id ? { action_id: joins.action_id } : {}),
  };
}

export const withRequestId = HttpEffect.withPreResponseHandler(
  (_request, response) => {
    const requestId = currentRequestId();
    return Effect.succeed(
      requestId
        ? HttpServerResponse.setHeader(
            response,
            traceHeaders.request,
            requestId,
          )
        : response,
    );
  },
);

export function noteBearer(credential: string) {
  const trace = traces.getStore();
  if (trace) trace.ownerBearer = credential.startsWith("ses_");
}

export function noteTaskOperation(operation: TaskOperation) {
  const trace = traces.getStore();
  if (trace) trace.taskOperation = operation;
}

export function noteExpectedRefusal() {
  const trace = traces.getStore();
  if (trace) trace.taskOutcome = "refused";
}

export function noteDependencyFault() {
  const trace = traces.getStore();
  if (trace) trace.taskOutcome = "failed";
}

export function httpSpans(
  record?: (
    sample: SpanSample,
    joins?: ReturnType<typeof readTraceJoins>,
    role?: TraceRole,
  ) => void,
) {
  function observe(raw: SpanSample) {
    const trace = traces.getStore();
    const operation =
      trace?.role === "server" ? trace.taskOperation : undefined;
    const attachOperation =
      operation !== undefined &&
      !raw.stage.startsWith("wal.") &&
      raw.stage !== "engine_load" &&
      raw.stage !== "job";
    const candidate = attachOperation
      ? { ...raw, metadata: { operation, ...raw.metadata } }
      : raw;
    const decoded = decodeSpanSample(candidate);
    if (decoded._tag === "None") return;
    const span = decoded.value;
    if (trace) {
      switch (span.stage) {
        case "authentication":
          if (span.outcome !== "completed") trace.authentication = "refused";
          else if (trace.authentication === "unknown")
            trace.authentication = "verified";
          trace.durations.authentication =
            (trace.durations.authentication ?? 0) + span.duration_ms;
          break;
        case "handler":
        case "writer_lock_wait":
        case "domain":
        case "database":
        case "encoding":
          trace.durations[span.stage] =
            (trace.durations[span.stage] ?? 0) + span.duration_ms;
          break;
      }
    }
    record?.(span, trace?.joins, trace?.role ?? "server");
  }

  function measure<A, E, R>(
    stage: "handler" | "encoding",
    run: Effect.Effect<A, E, R>,
  ) {
    return Effect.suspend(() => {
      const start_ms = performance.now();
      return Effect.onExit(run, (exit) =>
        Effect.sync(() => {
          const trace = traces.getStore();
          let outcome: "completed" | "failed" | "conflicted" | "refused" =
            Exit.isSuccess(exit) ? "completed" : "failed";
          if (stage === "handler") {
            if (trace?.taskOutcome) outcome = trace.taskOutcome;
            else if (
              Exit.isSuccess(exit) &&
              HttpServerResponse.isHttpServerResponse(exit.value)
            ) {
              const { status } = exit.value;
              if (status === 409) outcome = "conflicted";
              else if (status >= 500) outcome = "failed";
              else if (status >= 400) outcome = "refused";
            }
          }
          observe({
            stage,
            start_ms,
            duration_ms: performance.now() - start_ms,
            outcome,
          });
        }),
      );
    });
  }

  const withTiming = HttpEffect.withPreResponseHandler((_request, response) => {
    const trace = traces.getStore();
    const timing =
      trace?.ownerBearer &&
      trace.authentication === "verified" &&
      response.status !== 401 &&
      response.status !== 403
        ? serverTiming("owner_session", trace.durations)
        : undefined;
    return Effect.succeed(
      timing
        ? HttpServerResponse.setHeader(response, "server-timing", timing)
        : response,
    );
  });

  return {
    observe,
    observeStorage({
      engine: _engine,
      operation,
      ...sample
    }: StorageObservation) {
      observe(sample);
      if (operation === "write" && sample.stage === "wal.begin") {
        observe({
          stage: "writer_lock_wait",
          start_ms: sample.start_ms,
          duration_ms: sample.duration_ms,
          outcome: sample.outcome,
          metadata: { lock_holder: "external_or_unknown" },
        });
      }
    },
    handler: <A, E, R>(run: Effect.Effect<A, E, R>) => measure("handler", run),
    encode:
      <S extends Schema.ConstraintCodec<unknown, unknown, never, never>>(
        schema: S,
      ) =>
      <E, R>(run: Effect.Effect<S["Type"], E, R>) =>
        Effect.flatMap(run, (value) =>
          measure(
            "encoding",
            HttpServerResponse.schemaJson(schema)(value).pipe(Effect.orDie),
          ),
        ),
    encodeJson:
      <A>(serialize: (value: A) => string) =>
      <E, R>(run: Effect.Effect<A, E, R>) =>
        Effect.flatMap(run, (value) =>
          measure(
            "encoding",
            Effect.sync(() =>
              HttpServerResponse.text(serialize(value), {
                contentType: "application/json",
              }),
            ),
          ),
        ),
    withTiming,
  };
}
export type HttpSpans = ReturnType<typeof httpSpans>;

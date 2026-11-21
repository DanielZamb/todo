import { AsyncLocalStorage } from "node:async_hooks";
import {
  decodeSpanSample,
  type ObservedServerTimings,
  readTraceJoins,
  type SpanSample,
  serverTiming,
} from "@todo/profiler";
import type { StorageObservation } from "@todo/store";
import { Effect, Exit, type Schema } from "effect";
import { HttpEffect, HttpServerResponse } from "effect/http";

type RequestTrace = {
  readonly joins: ReturnType<typeof readTraceJoins>;
  readonly durations: { -readonly [K in keyof ObservedServerTimings]: number };
  ownerBearer: boolean;
  authentication: "unknown" | "verified" | "refused";
};
const traces = new AsyncLocalStorage<RequestTrace>();

export const traceRequest = (request: Request, run: () => Promise<Response>) =>
  traces.run(
    {
      joins: readTraceJoins(request.headers),
      durations: {},
      ownerBearer: false,
      authentication: "unknown",
    },
    run,
  );

export function noteBearer(credential: string) {
  const trace = traces.getStore();
  if (trace) trace.ownerBearer = credential.startsWith("ses_");
}

export function httpSpans(
  record?: (sample: SpanSample, joins?: RequestTrace["joins"]) => void,
) {
  function observe(raw: SpanSample) {
    const decoded = decodeSpanSample(raw);
    if (decoded._tag === "None") return;
    const span = decoded.value;
    const trace = traces.getStore();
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
    record?.(span, trace?.joins);
  }

  function measure<A, E, R>(
    stage: "handler" | "encoding",
    run: Effect.Effect<A, E, R>,
  ) {
    return Effect.suspend(() => {
      const start_ms = performance.now();
      return Effect.onExit(run, (exit) =>
        Effect.sync(() =>
          observe({
            stage,
            start_ms,
            duration_ms: performance.now() - start_ms,
            outcome: Exit.isSuccess(exit) ? "completed" : "failed",
          }),
        ),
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
      operation: _operation,
      ...sample
    }: StorageObservation) {
      observe(sample);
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
    withTiming,
  };
}
export type HttpSpans = ReturnType<typeof httpSpans>;

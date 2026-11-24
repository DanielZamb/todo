import {
  BearerCredential,
  Forbidden,
  RecordingCompare,
  RecordingExport,
  RecordingReceipt,
  RecordingRunList,
  RecordingShow,
  ServiceUnavailable,
  TodoApi,
} from "@todo/contract";
import { recordingUnavailableRefusals } from "@todo/profiler";
import type { Authority } from "@todo/store";
import { Effect, type Schema } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { hasDirectLoopback } from "./admission.ts";
import { accessError, storage } from "./errors.ts";
import { type HttpSpans, noteTaskOperation } from "./tracing.ts";

type ProfilerOperation =
  | "profiler.ingest"
  | "profiler.runs"
  | "profiler.show"
  | "profiler.export"
  | "profiler.compare";

function profilerStub<
  S extends Schema.ConstraintCodec<unknown, unknown, never, never>,
>(
  authority: Pick<Authority, "diagnosticsRead">,
  spans: HttpSpans,
  operation: ProfilerOperation,
  schema: S,
) {
  return Effect.gen(function* () {
    noteTaskOperation(operation);
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (!hasDirectLoopback(request.headers)) {
      return yield* Effect.fail(
        new Forbidden({ message: "direct_loopback_required" }),
      );
    }
    const credential = yield* BearerCredential;
    const read = yield* storage(() =>
      authority.diagnosticsRead(credential, () => true),
    );
    if (read.kind !== "read") return yield* Effect.fail(accessError(read));
    return yield* Effect.fail(
      new ServiceUnavailable({
        reason: "unavailable",
        message: recordingUnavailableRefusals.unavailable,
      }),
    );
  }).pipe(
    spans.encode(schema),
    Effect.map((response) =>
      HttpServerResponse.setHeader(response, "cache-control", "no-store"),
    ),
  );
}

/**
 * The five persistent profiler routes. In M6-8c contract prep (`c2`), requests
 * pass direct-loopback, anti-proxy, and audited Owner Session checks and stub
 * to 503 ServiceUnavailable until `c3` wires the persistent recorder.
 */
export function profilerHandlers({
  authority,
  spans,
}: {
  readonly authority: Pick<Authority, "diagnosticsRead">;
  readonly spans: HttpSpans;
}) {
  return {
    ingest: HttpApiBuilder.handler(TodoApi, "profiler", "ingest", () =>
      profilerStub(authority, spans, "profiler.ingest", RecordingReceipt),
    ),
    runs: HttpApiBuilder.handler(TodoApi, "profiler", "runs", () =>
      profilerStub(authority, spans, "profiler.runs", RecordingRunList),
    ),
    show: HttpApiBuilder.handler(TodoApi, "profiler", "show", () =>
      profilerStub(authority, spans, "profiler.show", RecordingShow),
    ),
    export: HttpApiBuilder.handler(TodoApi, "profiler", "export", () =>
      profilerStub(authority, spans, "profiler.export", RecordingExport),
    ),
    compare: HttpApiBuilder.handler(TodoApi, "profiler", "compare", () =>
      profilerStub(authority, spans, "profiler.compare", RecordingCompare),
    ),
  };
}

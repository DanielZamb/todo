import { BearerCredential, DiagnosticsSnapshot, TodoApi } from "@todo/contract";
import { type Authority, readDiagnosticFacts, type Store } from "@todo/store";
import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import {
  buildDiagnostics,
  type DiagnosticsCollector,
} from "../diagnostics/index.ts";
import { accessError, storage } from "./errors.ts";
import { type HttpSpans, noteTaskOperation } from "./tracing.ts";

/** What the Diagnostics route reads that is not in the store. */
export interface DiagnosticsSources {
  readonly collector: DiagnosticsCollector;
  /** The earliest time a scheduled job will next run, in milliseconds, or null. */
  readonly nextWakeAt: () => number | null;
  /**
   * The recorder's profiler object for the server's own run. Absent, or
   * undefined when the recorder cannot answer: the snapshot then has no
   * `profiler` and the rest of the read is kept.
   */
  readonly profiler?: (
    credential: string,
    detail: boolean,
  ) => Promise<DiagnosticsSnapshot["profiler"]>;
}

/**
 * GET /diagnostics. The Store decides who may read: only the Owner's Session,
 * anything else is refused (403 for a Token, 401 otherwise) and the refusal is
 * recorded. The snapshot is cut to its byte budget and is never cached.
 */
export function diagnosticsHandler({
  authority,
  store,
  spans,
  build,
  sources,
}: {
  readonly authority: Authority;
  readonly store: Store;
  readonly spans: HttpSpans;
  readonly build: string;
  readonly sources: DiagnosticsSources;
}) {
  const recorded = async (credential: string, detail: boolean) => {
    try {
      return await sources.profiler?.(credential, detail);
    } catch {
      return undefined;
    }
  };
  return HttpApiBuilder.handler(TodoApi, "diagnostics", "read", ({ query }) =>
    Effect.gen(function* () {
      noteTaskOperation("diagnostics");
      const credential = yield* BearerCredential;
      const detail = query.detail === "true";
      const read = yield* storage(() =>
        authority.diagnosticsRead(credential, (reader, time) =>
          readDiagnosticFacts(store, reader, time),
        ),
      );
      if (read.kind !== "read") return yield* Effect.fail(accessError(read));
      const profiler = yield* Effect.promise(() =>
        recorded(credential, detail),
      );
      return yield* storage(() =>
        buildDiagnostics(
          read.value,
          sources.collector.facts({
            version: build,
            memoryBytes: process.memoryUsage().rss,
            nextWakeAt: sources.nextWakeAt(),
            generation: read.value.generation,
            credentials: read.value.credentials,
            profiler,
          }),
        ),
      );
    }).pipe(
      spans.encode(DiagnosticsSnapshot),
      Effect.map((response) =>
        HttpServerResponse.setHeader(response, "cache-control", "no-store"),
      ),
    ),
  );
}

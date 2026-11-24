import {
  DiagnosticCount,
  DiagnosticRunId,
  IncomingRecordingBatch,
  RecordingCompare,
  RecordingExport,
  RecordingReceipt,
  RecordingRunList,
  RecordingShow,
  recordingLimits,
} from "@todo/profiler";
import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";
import {
  Forbidden,
  InternalError,
  NotFound,
  QueryRejected,
  RecordingBadRequest,
  RecordingConflict,
  ServiceUnavailable,
} from "./errors.ts";
import { Authorization, RequestDecoding } from "./middleware.ts";

const noStore = { "cache-control": Schema.Literal("no-store") };
const runParams = { run: DiagnosticRunId };
const runsCursor = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: recordingLimits.knownRuns }),
);

/**
 * Persistent diagnostic recording ingest and query routes, accessible only to
 * the Owner's Session over direct loopback without proxy headers.
 */
export const Profiler = HttpApiGroup.make("profiler")
  .add(
    HttpApiEndpoint.post("ingest", "/diagnostics/profiler/ingest", {
      query: { dry_run: Schema.optionalKey(Schema.Literal("true")) },
      payload: IncomingRecordingBatch,
      success: HttpApiSchema.WithHeaders(RecordingReceipt, noStore),
      error: [
        QueryRejected,
        Forbidden,
        RecordingConflict,
        ServiceUnavailable,
        InternalError,
      ],
    })
      .annotate(
        OpenApi.Description,
        "Admit or dry-run validate a client diagnostic recording batch in the persistent recorder. Requires an Owner Session on direct loopback.",
      )
      .middleware(RequestDecoding),
    HttpApiEndpoint.get("runs", "/diagnostics/profiler/runs", {
      query: { cursor: Schema.optionalKey(runsCursor) },
      success: HttpApiSchema.WithHeaders(RecordingRunList, noStore),
      error: [QueryRejected, Forbidden, ServiceUnavailable, InternalError],
    })
      .annotate(
        OpenApi.Description,
        "List visible diagnostic recording runs with event, byte, and batch counts plus current recorder status.",
      )
      .middleware(RequestDecoding),
    HttpApiEndpoint.get("show", "/diagnostics/profiler/runs/:run", {
      params: runParams,
      success: HttpApiSchema.WithHeaders(RecordingShow, noStore),
      error: [
        QueryRejected,
        Forbidden,
        NotFound,
        RecordingConflict,
        ServiceUnavailable,
        InternalError,
      ],
    })
      .annotate(
        OpenApi.Description,
        "Summarize a recorded diagnostic run across interaction groups (capped at 256 groups) with continuity and recovery indicators.",
      )
      .middleware(RequestDecoding),
    HttpApiEndpoint.get("export", "/diagnostics/profiler/runs/:run/export", {
      params: runParams,
      query: { cursor: Schema.optionalKey(DiagnosticCount) },
      success: HttpApiSchema.WithHeaders(RecordingExport, noStore),
      error: [
        QueryRejected,
        RecordingBadRequest,
        Forbidden,
        NotFound,
        ServiceUnavailable,
        InternalError,
      ],
    })
      .annotate(
        OpenApi.Description,
        "Export a single recorded batch page for a run using a monotonic integer ordinal cursor.",
      )
      .middleware(RequestDecoding),
    HttpApiEndpoint.get("compare", "/diagnostics/profiler/compare", {
      query: { before: DiagnosticRunId, after: DiagnosticRunId },
      success: HttpApiSchema.WithHeaders(RecordingCompare, noStore),
      error: [
        QueryRejected,
        RecordingBadRequest,
        Forbidden,
        NotFound,
        RecordingConflict,
        ServiceUnavailable,
        InternalError,
      ],
    })
      .annotate(
        OpenApi.Description,
        "Compare two comparable diagnostic runs when both are complete and share app, contract, fixture, script, environment, configuration, render stage, and concurrency.",
      )
      .middleware(RequestDecoding),
  )
  .middleware(Authorization);

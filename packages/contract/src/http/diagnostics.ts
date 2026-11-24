import { DiagnosticsSnapshot } from "@todo/profiler";
import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";
import { Forbidden, InternalError, QueryRejected } from "./errors.ts";
import { Authorization, RequestDecoding } from "./middleware.ts";

/** What the server is doing now, read by the Owner's Session and by nothing else. */
export const Diagnostics = HttpApiGroup.make("diagnostics")
  .add(
    HttpApiEndpoint.get("read", "/diagnostics", {
      query: { detail: Schema.optionalKey(Schema.Literal("true")) },
      success: HttpApiSchema.WithHeaders(DiagnosticsSnapshot, {
        "cache-control": Schema.Literal("no-store"),
      }),
      error: [QueryRejected, Forbidden, InternalError],
    })
      .annotate(
        OpenApi.Description,
        "The Owner's Diagnostics: storage, operations, open streams, credentials in force, errors, request latency, the scheduler, and what the server's own Spans did in the last five minutes. At most 49,152 encoded bytes, or 65,536 with detail=true; what a list left out is counted in omitted. Only the Owner's Session may read it, and it is never cached.",
      )
      .middleware(RequestDecoding),
  )
  .middleware(Authorization);

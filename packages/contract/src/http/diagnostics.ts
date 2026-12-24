import { AuthRejectionPage, AuthRejectionQuery } from "@todo/domain/history";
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
    HttpApiEndpoint.get("authRejections", "/diagnostics/auth-rejections", {
      query: AuthRejectionQuery.fields,
      success: HttpApiSchema.WithHeaders(AuthRejectionPage, {
        "cache-control": Schema.Literal("no-store"),
      }),
      error: [QueryRejected, Forbidden, InternalError],
    })
      .annotate(
        OpenApi.Description,
        "Refused sign-ins and access attempts, newest first: when, what was tried, why it was refused, which credential tried it and which Profile it named. A credential's repeat of the same refusal within a minute is recorded once, except a wrong passphrase, which is always recorded. Pass next_before as before for the older page. Only the Owner's Session may read it, and it is never cached.",
      )
      .middleware(RequestDecoding),
  )
  .middleware(Authorization);

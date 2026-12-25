import { ProfileId } from "@todo/domain";
import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";
import { ChangeEvent } from "../history/change-events.ts";
import { PatchEvent } from "../sync/patch-events.ts";
import {
  Forbidden,
  InternalError,
  ProfileNotFound,
  QueryRejected,
  Unauthorized,
} from "./errors.ts";
import { Authorization, RequestDecoding } from "./middleware.ts";

const cacheControl = { "cache-control": Schema.Literal("no-store") };
/** How often a quiet Patch stream sends a comment. A client may count on that only when the response says so. */
export const STREAM_HEARTBEAT_HEADER = "X-Todo-Stream-Heartbeat-Seconds";
const patchHeaders = {
  ...cacheControl,
  "x-todo-stream-heartbeat-seconds": Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^[1-9][0-9]{0,3}$/u)),
  ),
};
const resume = { "last-event-id": Schema.optionalKey(Schema.String) };
const errors = [QueryRejected, Forbidden, ProfileNotFound, InternalError];

export const ChangeStreamError = Schema.Union([
  Unauthorized,
  Forbidden,
  ProfileNotFound,
  InternalError,
]);

export const Changes = HttpApiGroup.make("changes")
  .add(
    HttpApiEndpoint.get("stream", "/profiles/:profile/events", {
      params: { profile: ProfileId },
      headers: {
        ...resume,
        "x-todo-client": Schema.optionalKey(
          Schema.Literals(["electron", "swiftui", "cli"]),
        ),
        "x-todo-generation": Schema.optionalKey(Schema.String),
      },
      success: HttpApiSchema.WithHeaders(
        HttpApiSchema.StreamSse({
          events: ChangeEvent,
          error: ChangeStreamError,
        }),
        cacheControl,
      ),
      error: errors,
    })
      .annotate(
        OpenApi.Description,
        "Legacy committed operations in Profile order. Resume with a decimal Last-Event-ID and the public X-Todo-Generation. Data event kinds are additive within the major.",
      )
      .middleware(RequestDecoding),
  )
  .middleware(Authorization);

export const Patches = HttpApiGroup.make("patches")
  .add(
    HttpApiEndpoint.get("stream", "/profiles/:profile/patches", {
      params: { profile: ProfileId },
      headers: {
        ...resume,
        "x-todo-client": Schema.optionalKey(
          Schema.Literals(["electron", "swiftui", "cli"]),
        ),
      },
      success: HttpApiSchema.WithHeaders(
        HttpApiSchema.StreamSse({ events: PatchEvent }),
        patchHeaders,
      ),
      error: errors,
    })
      .annotate(
        OpenApi.Description,
        "The data event set is closed within this major: bootstrap, patch, and reset. Comments are ignorable. X-Todo-Stream-Heartbeat-Seconds, when present, is the longest the server leaves the stream without a byte: it sends a comment when nothing else is due. Omit Last-Event-ID for a Bootstrap, or send its exact opaque Cursor to resume. Bootstrap and Patch ids equal the Cursor. Reset has no id and ends the stream.",
      )
      .annotate(OpenApi.Transform, (operation) => {
        const sse = operation.responses?.[200]?.content?.["text/event-stream"];
        if (sse) delete sse["x-effect-stream"];
        return operation;
      })
      .middleware(RequestDecoding),
  )
  .middleware(Authorization);

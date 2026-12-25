import { ChangeEvent, ChangeStreamError, PatchEvent } from "@todo/contract";
import { measureSpan } from "@todo/profiler";
import { Cause, Schema } from "effect";
import { Sse } from "effect/encoding";
import type { HttpSpans } from "../http/tracing.ts";

const utf8 = new TextEncoder();
const encodeChange = Schema.encodeSync(ChangeEvent);
const encodePatch = Schema.encodeSync(PatchEvent);
const encodeFailure = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.toCodecJson(Schema.Cause(ChangeStreamError, Schema.Defect())),
  ),
);

function frame(event: {
  readonly id?: string;
  readonly event: string;
  readonly data: string;
}) {
  return utf8.encode(
    Sse.encoder.write({ ...event, id: event.id, _tag: "Event" }),
  );
}

export const changeFrame = (event: ChangeEvent) => frame(encodeChange(event));
/** A comment that every reader ignores: it says that a resumed stream is open, or that a quiet one still is. */
export const comment = () => utf8.encode(":\n\n");

export function patchFrame(event: PatchEvent, observe: HttpSpans["observe"]) {
  return measureSpan(
    () => frame(encodePatch(event)),
    (interval, bytes) => {
      observe({
        stage: "encoding",
        ...interval,
        outcome: "completed",
        metadata: {
          operation: "stream",
          bytes: bytes.byteLength,
          ...(event.event === "bootstrap"
            ? { rows: event.data.tasks.length }
            : {}),
        },
      });
    },
  );
}

export function failureFrame(error: typeof ChangeStreamError.Type) {
  return frame({
    event: "effect/http-api/stream/failure",
    data: encodeFailure(Cause.fail(error)),
  });
}

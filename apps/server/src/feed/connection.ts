import {
  type ChangeStreamError,
  STREAM_HEARTBEAT_HEADER,
} from "@todo/contract";
import type {
  Authority,
  FeedDelivery,
  FeedWake,
  ProfileGrant,
} from "@todo/store";
import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { accessError, storageFailure } from "../http/errors.ts";
import { comment, failureFrame } from "./wire.ts";

export type OpenFeed = Extract<
  ReturnType<Authority["feed"]["open"]>,
  { kind: "opened" }
>;
export type Subscription = {
  readonly feed: Authority["feed"];
  readonly grant: ProfileGrant;
  readonly signal: AbortSignal;
};

type Refusal = Extract<
  ReturnType<Authority["feed"]["open"]>,
  { kind: "auth_refused" }
>;

export type Publication = {
  readonly fence: FeedDelivery<unknown>;
  readonly bytes: Uint8Array;
  readonly handedOff?: (bytes: number) => void;
  readonly sent?: () => void;
};

export type Publications = AsyncGenerator<
  Publication,
  Refusal | undefined,
  boolean
>;

/** Longer than any proxy's idle limit would be wasted; a client gives up after two of these without a byte. */
const heartbeatSeconds = 15;

export function feedResponse({
  open,
  lifetime,
  read,
  request,
  mode,
  heartbeatMs = heartbeatSeconds * 1000,
}: {
  readonly open: OpenFeed;
  readonly lifetime: AbortController;
  readonly request: AbortSignal;
  readonly read: Publications;
  readonly mode: "legacy" | "patch";
  readonly heartbeatMs?: number;
}) {
  let accepted = false;
  let cancelled = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  function release() {
    clearInterval(heartbeat);
    lifetime.abort();
    open.close();
    request.removeEventListener("abort", release);
  }
  request.addEventListener("abort", release, { once: true });
  if (request.aborted) release();

  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        if (mode !== "patch" || lifetime.signal.aborted) return;
        // Only into an empty queue: a client that stopped reading gets no more of them.
        heartbeat = setInterval(() => {
          if (!lifetime.signal.aborted && controller.desiredSize === 0)
            controller.enqueue(comment());
        }, heartbeatMs);
        heartbeat.unref();
      },
      async pull(controller) {
        function finish(error?: typeof ChangeStreamError.Type) {
          if (error && mode === "legacy" && !lifetime.signal.aborted)
            controller.enqueue(failureFrame(error));
          controller.close();
          release();
          void read.return(undefined);
        }
        try {
          while (!lifetime.signal.aborted) {
            const next = await read.next(accepted);
            if (lifetime.signal.aborted) break;
            if (next.done) {
              finish(next.value && accessError(next.value));
              return;
            }
            const frame = next.value;
            const delivery = frame.fence.deliver(() => {
              if (lifetime.signal.aborted) return false;
              controller.enqueue(frame.bytes);
              frame.handedOff?.(frame.bytes.byteLength);
              frame.sent?.();
              return true;
            });
            if (delivery.kind === "auth_refused") {
              finish(accessError(delivery));
              return;
            }
            accepted = delivery.kind === "delivered" && delivery.value;
            if (accepted) return;
          }
          finish();
        } catch {
          if (!cancelled)
            finish(lifetime.signal.aborted ? undefined : storageFailure());
        }
      },
      cancel() {
        cancelled = true;
        release();
        return read.return(undefined).then(() => undefined);
      },
    },
    { highWaterMark: 0 },
  );
  return HttpServerResponse.raw(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      ...(mode === "patch" && {
        [STREAM_HEARTBEAT_HEADER]: String(heartbeatSeconds),
      }),
    },
  });
}

export function inspect<A>(prepared: FeedDelivery<A>) {
  const result = prepared.deliver((value) => ({ value }));
  return result.kind === "delivered"
    ? { kind: result.kind, value: result.value.value }
    : result;
}

/**
 * Waits until a stream that has read `range` may have more to say: the wake it
 * is told of a write by, or its fallback, after which the store is asked
 * quietly. A stream that stays idle goes round here and reads no batch, so it
 * costs next to nothing and records nothing. `turned` is whatever else can end
 * the wait, such as the day.
 */
export async function untilNews(
  { feed, grant, signal }: Subscription,
  wake: FeedWake,
  revision: number,
  range: Parameters<Authority["feed"]["unchanged"]>[1],
  turned: () => boolean = () => false,
) {
  let seen = revision;
  do {
    await Effect.runPromise(wake.wait(seen), { signal });
    seen = wake.version;
  } while (!signal.aborted && !turned() && feed.unchanged(grant, range));
}

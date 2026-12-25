import type { RemoteRoute } from "./remote-address.ts";
import {
  attachRequestBytes,
  attachResponseBytes,
  type BodyLimits,
  OversizedBody,
  readBody,
  readWithin,
  takeResponseBytes,
} from "./response-body.ts";
import type { Rung } from "./route-types.ts";

/** One request on its way over one route. */
export type Flight = {
  readonly rung: Rung;
  readonly startedAt: number;
  readonly controller: AbortController;
  readonly write: boolean;
  /** Still waiting for the answer to begin, or for the first event of a stream. */
  waiting: boolean;
  /** Ended because its route was given up, which is no failure of this request. */
  lost: boolean;
  /** Ended because this request ran out of time. */
  expired: boolean;
  /** Ends a write soon whose route was given up. */
  leaving: ReturnType<typeof setTimeout> | undefined;
  /** Moves an open Patch stream, which resumes from its Cursor on the new route. */
  end: (() => void) | undefined;
};

/** The same request to another address. Nothing else about it may differ. */
export function readdress(
  request: Request,
  route: RemoteRoute,
  body: Uint8Array<ArrayBuffer> | undefined,
  { controller }: Flight,
) {
  const { pathname, search } = new URL(request.url);
  const next = new Request(`${route.url}${pathname}${search}`, {
    method: request.method,
    headers: new Headers(request.headers),
    ...(body === undefined ? {} : { body }),
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal: controller.signal,
  });
  if (body !== undefined) attachRequestBytes(next, body);
  return next;
}

export const isEventStream = (response: Response) =>
  response.body !== null &&
  response.headers
    .get("content-type")
    ?.toLowerCase()
    .startsWith("text/event-stream") === true;

const withBody = (
  { status, statusText, headers }: Response,
  body: BodyInit | null,
) => new Response(body, { status, statusText, headers });

/** Reads an ordinary answer to its end, so that a route which stops halfway fails while another can still be asked. */
export async function wholeAnswer(
  response: Response,
  { controller }: Flight,
  limits: BodyLimits,
) {
  if (response.body === null) return response;
  const bytes =
    takeResponseBytes(response) ??
    (await readBody(response, controller.signal, limits)) ??
    new Uint8Array();
  const whole = withBody(response, bytes);
  attachResponseBytes(whole, bytes);
  return whole;
}

/** The most parts that an event may come in, because each costs memory of its own, however short it is. */
const maxEventParts = 256 * 1024;

const newline = 0x0a;
const carriageReturn = 0x0d;
const colon = 0x3a;

/** Says when a stream has sent its first whole event. With `comments`, a comment is enough: it answers a Cursor. */
function firstEvent(comments: boolean) {
  let length = 0;
  let comment = false;
  let said = false;
  return (chunk: Uint8Array) => {
    let at = 0;
    while (at < chunk.length) {
      const end = chunk.indexOf(newline, at);
      const stop = end === -1 ? chunk.length : end;
      if (length === 0 && stop > at) comment = chunk[at] === colon;
      length +=
        stop -
        at -
        (end !== -1 && stop > at && chunk[stop - 1] === carriageReturn ? 1 : 0);
      if (end === -1) return false;
      if (length === 0) {
        if (said) return true;
      } else if (comments || !comment) said = true;
      length = 0;
      at = end + 1;
    }
    return false;
  };
}

export type StreamHooks = {
  /** The stream can no longer be used. */
  readonly landed: () => void;
  /** It broke or ended although nobody here asked for that. */
  readonly broke: () => void;
};

/** Hands a stream on, and keeps its flight known until it ends. A lost route is an error to its reader. */
export function carryStream(
  response: Response,
  flight: Flight,
  { landed, broke }: StreamHooks,
) {
  return carry(response, flight, { landed, broke }, undefined);
}

/**
 * Hands a Patch stream on. Until its first event is whole nothing has reached the reader, so a stream that breaks,
 * ends or stays silent before that is replaced by one over another route. After that, a change of route ends it, and
 * the reader resumes from its Cursor.
 */
export function carryPatches(
  response: Response,
  flight: Flight,
  hooks: StreamHooks & {
    readonly resumes: boolean;
    readonly silenceMs: number;
    /** The most that may come before the first event is whole. */
    readonly maxEventBytes: number;
    readonly opened: () => void;
    /** Another stream for the same request, or a failure when there is no route left to try. */
    readonly replace: (error: unknown) => Promise<Response>;
  },
) {
  return carry(response, flight, hooks, hooks);
}

function carry(
  response: Response,
  flight: Flight,
  { landed, broke }: StreamHooks,
  opening: Parameters<typeof carryPatches>[2] | undefined,
) {
  if (response.body === null) throw new Error("A stream needs a body.");
  const { signal } = flight.controller;
  let reader = response.body.getReader();
  let replaced = false;
  let phase: "opening" | "open" | "closed" = opening ? "opening" : "open";
  const release = () => {
    void reader.cancel().catch(() => {});
    flight.controller.abort();
  };
  const finish = () => {
    if (phase === "closed") return false;
    phase = "closed";
    flight.end = undefined;
    landed();
    return true;
  };

  async function open(hooks: NonNullable<typeof opening>) {
    const whole = firstEvent(hooks.resumes);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await readWithin(
        reader.read(),
        hooks.silenceMs,
        signal,
      );
      if (done) throw new Error("The stream ended before its first event.");
      chunks.push(value);
      if (whole(value)) return chunks;
      size += value.byteLength;
      if (size > hooks.maxEventBytes || chunks.length >= maxEventParts)
        throw new OversizedBody(hooks.maxEventBytes);
    }
  }

  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const interrupted = () => {
          // While it opens, `pull` finds out and asks for another stream.
          if (replaced || phase !== "open" || !finish()) return;
          broke();
          controller.error(new Error("The route to the host was lost."));
          release();
        };
        if (signal.aborted) interrupted();
        else signal.addEventListener("abort", interrupted, { once: true });
        if (opening)
          flight.end = () => {
            flight.lost = true;
            flight.controller.abort();
          };
      },
      async pull(controller) {
        try {
          if (phase === "opening" && opening) {
            try {
              for (const chunk of await open(opening))
                controller.enqueue(chunk);
              if (phase !== "opening") return;
              phase = "open";
              flight.end = () => {
                if (!finish()) return;
                controller.close();
                release();
              };
              opening.opened();
              return;
            } catch (error) {
              if (phase !== "opening") return;
              const failed = reader;
              flight.end = undefined;
              replaced = true;
              landed();
              void failed.cancel().catch(() => {});
              const next = await opening.replace(error);
              if (phase !== "opening") {
                void next.body?.cancel().catch(() => {});
                return;
              }
              if (next.status !== 200 || !isEventStream(next) || !next.body)
                throw new Error("The new route did not open the stream.");
              reader = next.body.getReader();
              phase = "open";
            }
          }
          const { done, value } = await reader.read();
          if (phase === "closed") return;
          if (!done) {
            controller.enqueue(value);
            return;
          }
          if (replaced) phase = "closed";
          else {
            finish();
            broke();
          }
          controller.close();
        } catch (error) {
          if (phase === "closed") return;
          if (replaced) phase = "closed";
          else {
            finish();
            broke();
          }
          controller.error(error);
          release();
        }
      },
      cancel() {
        if (replaced) phase = "closed";
        else finish();
        release();
      },
    },
    { highWaterMark: 0 },
  );
  return withBody(response, body);
}

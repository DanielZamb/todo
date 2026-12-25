import {
  type Cursor,
  Forbidden,
  InternalError,
  ProfileNotFound,
  STREAM_HEARTBEAT_HEADER,
  SyncEnvelope,
  Unauthorized,
} from "@todo/contract";
import type { ProfileId } from "@todo/domain";
import { Schema } from "effect";
import { operationLifetime } from "./cancellation.ts";
import {
  authRequired,
  HttpRefusal,
  httpFailureStatus,
  invalidArgs,
  invalidResponse,
  runtimeFailure,
  serverRequired,
  withHttpStatus,
} from "./failures.ts";
import type { createHttp, ScopeIdentity } from "./http.ts";
import { type RequestOptions, startSpan } from "./observation.ts";
import {
  discardBody,
  ordinaryBody,
  readBody,
  readWithin,
  SilentBody,
} from "./response-body.ts";
import { sseFrames } from "./sse-frames.ts";

export type PatchFeedOptions = RequestOptions & {
  readonly cursor?: Cursor;
  readonly requireBootstrap?: boolean;
  /** The server took the credential and the Cursor, and has nothing to send yet. */
  readonly onIdle?: () => void;
  /** Fails when nothing at all comes for this long. For a caller that waits for a Bootstrap, not for changes. */
  readonly silenceMs?: number;
};

/**
 * The longest silence on a stream whose server promised a heartbeat. Twice its interval, so that one late heartbeat
 * does not count. A server that promises nothing may stay silent for as long as nothing changes.
 */
function heartbeatLimit(response: Response) {
  const seconds = Number(response.headers.get(STREAM_HEARTBEAT_HEADER));
  return Number.isInteger(seconds) && seconds > 0 && seconds <= 3_600
    ? seconds * 2_000
    : undefined;
}

const decodeEnvelope = Schema.decodeUnknownSync(SyncEnvelope);
const decodeRefusal = {
  401: Schema.decodeUnknownSync(Schema.fromJsonString(Unauthorized)),
  403: Schema.decodeUnknownSync(Schema.fromJsonString(Forbidden)),
  404: Schema.decodeUnknownSync(Schema.fromJsonString(ProfileNotFound)),
  500: Schema.decodeUnknownSync(Schema.fromJsonString(InternalError)),
};

export async function refuseHandshake(
  response: Response,
  signal: AbortSignal,
): Promise<never> {
  const { status } = response;
  if (status !== 401 && status !== 403 && status !== 404 && status !== 500)
    throw invalidResponse(`Unexpected Todo Patch response (HTTP ${status}).`);
  let body: unknown;
  try {
    body = decodeRefusal[status](
      new TextDecoder().decode(
        (await readBody(response, signal, ordinaryBody)) ?? undefined,
      ),
    );
  } catch {
    throw invalidResponse(
      `The Todo Patch refusal did not match the contract (HTTP ${status}).`,
    );
  }
  if (status === 401) throw authRequired();
  throw new HttpRefusal(status, body);
}

export async function* readPatchFeed(
  http: ReturnType<typeof createHttp>,
  identity: ScopeIdentity<ProfileId>,
  epoch: AbortSignal,
  options: PatchFeedOptions,
): AsyncGenerator<SyncEnvelope, void, void> {
  const lifetime = operationLifetime(epoch, options.signal);
  let response: Response | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const closeReader = () => {
    if (reader) {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
      reader = undefined;
    }
    if (response) discardBody(response);
  };
  lifetime.signal.addEventListener("abort", closeReader, { once: true });
  try {
    lifetime.assertCurrent();
    const { profile } = identity;
    const path = `/profiles/${encodeURIComponent(profile)}/patches`;
    const url = new URL(path, http.base);
    if (url.pathname !== path) throw invalidArgs("Invalid Todo Profile path.");
    const request = new Request(url, {
      signal: lifetime.signal,
      headers: { Accept: "text/event-stream" },
    });
    const { cursor } = options;
    if (cursor !== undefined) {
      try {
        request.headers.set("Last-Event-ID", cursor);
        if (request.headers.get("Last-Event-ID") !== cursor) throw new Error();
      } catch {
        throw invalidArgs("The Todo Cursor cannot be used as Last-Event-ID.");
      }
    }
    response = await http.exchange(request, identity, lifetime, options);
    lifetime.assertCurrent();
    if (response.status !== 200)
      await refuseHandshake(response, lifetime.signal);
    if (
      response.headers
        .get("content-type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase() !== "text/event-stream" ||
      response.body === null
    )
      throw invalidResponse("The Todo Patch response is not an event stream.");

    const activeReader = response.body.getReader();
    reader = activeReader;
    const utf8 = new TextDecoder("utf-8", { fatal: true });
    const feed = sseFrames();
    const heartbeatMs = heartbeatLimit(response);
    let first = true;
    let idle = false;
    let heard = false;
    for (;;) {
      lifetime.assertCurrent();
      let chunk: Awaited<ReturnType<typeof activeReader.read>>;
      try {
        chunk = await readWithin(
          activeReader.read(),
          options.silenceMs ?? heartbeatMs,
          lifetime.signal,
        );
      } catch (error) {
        if (!(error instanceof SilentBody))
          throw serverRequired("The Todo Patch connection was interrupted.");
        // Nobody is at the other end any more. The caller opens a new stream from its Cursor.
        if (heard && options.silenceMs === undefined) return;
        throw serverRequired(
          `The Todo server sent nothing for ${error.waitedMs / 1000} s.`,
        );
      }
      lifetime.assertCurrent();
      if (chunk.done) {
        if (first && cursor === undefined && options.requireBootstrap)
          throw invalidResponse(
            "The Todo server did not return a Profile Bootstrap.",
          );
        // It may end inside a character when it moves to another route. An unfinished event was never handed on.
        return;
      }
      heard = true;
      let text: string;
      try {
        text = utf8.decode(chunk.value, { stream: true });
      } catch {
        throw invalidResponse("The Todo Patch response is not valid UTF-8.");
      }
      for (const frame of feed(text)) {
        lifetime.assertCurrent();
        if (
          frame.event !== "bootstrap" &&
          frame.event !== "patch" &&
          frame.event !== "reset"
        )
          throw runtimeFailure(
            "incompatible_contract",
            "The Todo Patch stream sent an undeclared event for its contract major.",
          );
        const finish = startSpan(
          http.observe,
          first ? options.trace : undefined,
          "decode",
        );
        let envelope: SyncEnvelope;
        try {
          const data: unknown = JSON.parse(frame.data);
          if (
            frame.event === "reset" &&
            typeof data === "object" &&
            data !== null &&
            "cursor" in data
          )
            throw invalidResponse("A Todo Reset cannot carry a Cursor.");
          envelope = decodeEnvelope(data);
          if (
            envelope.kind !== frame.event ||
            (envelope.kind === "reset"
              ? frame.id !== undefined
              : frame.id !== envelope.cursor ||
                envelope.profile_id !== profile) ||
            (first && cursor === undefined && envelope.kind !== "bootstrap") ||
            (envelope.kind === "bootstrap" && (!first || cursor !== undefined))
          )
            throw invalidResponse(
              "The Todo Patch event does not match its envelope or scope.",
            );
        } catch {
          finish("failed");
          throw invalidResponse(
            "The Todo Patch event does not match its envelope or scope.",
          );
        }
        finish("completed");
        first = false;
        if (envelope.kind === "reset") closeReader();
        lifetime.assertCurrent();
        yield envelope;
        if (envelope.kind === "reset") return;
      }
      if (first && !idle) {
        idle = true;
        options.onIdle?.();
      }
    }
  } catch (error) {
    const status = response?.status ?? httpFailureStatus(error);
    try {
      lifetime.assertCurrent();
    } catch (cancelled) {
      throw withHttpStatus(cancelled, status);
    }
    throw withHttpStatus(error, status);
  } finally {
    lifetime.close();
    lifetime.signal.removeEventListener("abort", closeReader);
    closeReader();
  }
}

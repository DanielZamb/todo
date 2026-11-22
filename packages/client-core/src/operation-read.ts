import { CommittedOperation } from "@todo/contract";
import type { ProfileId } from "@todo/domain";
import { eventFacts } from "@todo/domain/history";
import { Schema } from "effect";
import { operationLifetime, untilAbort } from "./cancellation.ts";
import { invalidResponse, serverRequired, withHttpStatus } from "./failures.ts";
import type { createHttp, ScopeIdentity } from "./http.ts";
import type { RequestOptions } from "./observation.ts";
import { refuseHandshake } from "./patch-feed.ts";
import { discardBody } from "./response-body.ts";
import { sseFrames } from "./sse-frames.ts";

export type OperationReadOptions = RequestOptions & {
  /** The public generation the caller's cut is in (`through.generation`). */
  readonly generation: string;
  /** How long to wait for the frame; no frame by then means no such operation. */
  readonly deadlineMs?: number;
};

const decodeOperation = Schema.decodeUnknownSync(CommittedOperation);

/**
 * Finds one committed operation of a Profile by its sequence, through the
 * committed-operation stream the server already serves (Legacy changes,
 * `GET /profiles/{p}/events`): resume after `seq - 1`, take the first
 * `operation` frame, and close the stream. It is a read, with the caller's own
 * credential. It answers `undefined` when the stream names no operation at
 * `seq`: the first frame is a later sequence (an operation that was rejected is
 * not committed), a `reload` says the sequence lies outside the generation's
 * window, or nothing arrives before the deadline. Nothing else reads this stream.
 */
export async function readOperation(
  http: ReturnType<typeof createHttp>,
  identity: ScopeIdentity<ProfileId>,
  epoch: AbortSignal,
  seq: number,
  options: OperationReadOptions,
): Promise<typeof CommittedOperation.Type | undefined> {
  const deadline = AbortSignal.timeout(options.deadlineMs ?? 1000);
  const caller = options.signal
    ? AbortSignal.any([options.signal, deadline])
    : deadline;
  const lifetime = operationLifetime(epoch, caller);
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
  const expired = () =>
    deadline.aborted && !epoch.aborted && !options.signal?.aborted;
  try {
    lifetime.assertCurrent();
    const path = `/profiles/${encodeURIComponent(identity.profile)}/events`;
    const request = new Request(new URL(path, http.base), {
      signal: lifetime.signal,
      headers: {
        Accept: "text/event-stream",
        "Last-Event-ID": String(seq - 1),
        "X-Todo-Generation": options.generation,
        "X-Todo-Client": "cli",
      },
    });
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
      throw invalidResponse("The Todo change response is not an event stream.");
    const active = response.body.getReader();
    reader = active;
    const utf8 = new TextDecoder("utf-8", { fatal: true });
    const feed = sseFrames();
    for (;;) {
      lifetime.assertCurrent();
      let chunk: Awaited<ReturnType<typeof active.read>>;
      try {
        chunk = await untilAbort(active.read(), lifetime.signal);
      } catch {
        if (expired()) return undefined;
        throw serverRequired("The Todo change connection was interrupted.");
      }
      if (chunk.done) return undefined;
      let text: string;
      try {
        text = utf8.decode(chunk.value, { stream: true });
      } catch {
        throw invalidResponse("The Todo change response is not valid UTF-8.");
      }
      for (const frame of feed(text)) {
        if (frame.event === "ready") continue;
        if (frame.event === "reload") return undefined;
        if (frame.event !== "operation")
          throw invalidResponse(
            "The Todo change stream sent an undeclared event.",
          );
        let operation: typeof CommittedOperation.Type;
        try {
          operation = decodeOperation(JSON.parse(frame.data));
        } catch {
          throw invalidResponse(
            "The Todo operation does not match its schema.",
          );
        }
        if (frame.id !== String(operation.seq))
          throw invalidResponse("The Todo operation does not match its id.");
        return operation.seq === seq ? operation : undefined;
      }
    }
  } catch (error) {
    if (expired()) return undefined;
    throw withHttpStatus(error, response?.status);
  } finally {
    lifetime.close();
    lifetime.signal.removeEventListener("abort", closeReader);
    closeReader();
  }
}

/**
 * The Task a Revert of this operation addresses, as candidate 15 finds it: only
 * a committed operation has one; a Dependency change names its dependent, and
 * any other event the first Task it changed, as it stands afterwards or, for a
 * departure or a Delete, before.
 */
export function revertTarget(
  operation: typeof CommittedOperation.Type,
  profile: ProfileId,
) {
  const { event } = operation;
  if (event.kind === "DependencyAdded" || event.kind === "DependencyRemoved")
    return event.dependent_id;
  if (
    event.kind === "AuthChanged" ||
    event.kind === "ProfileDeleted" ||
    event.kind === "ReminderFired" ||
    event.kind === "DatabaseRestored"
  )
    return null;
  const [primary] = eventFacts(event, profile).tasks ?? [];
  return (primary?.after ?? primary?.before)?.id ?? null;
}

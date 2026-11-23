import type { DiagnosticEventOf } from "@todo/profiler";
import { ClientFailure, HttpRefusal, httpFailureStatus } from "./failures.ts";
import type {
  RequestEvent,
  RequestObserver,
  RequestTrace,
} from "./observation.ts";
import { routeOperation } from "./route-operation.ts";

type Method = DiagnosticEventOf<"request.started">["method"];
type Outcome = DiagnosticEventOf<"request.finished">["outcome"];
const methods: ReadonlySet<string> = new Set<Method>([
  "GET",
  "POST",
  "PATCH",
  "DELETE",
  "PUT",
  "HEAD",
  "OPTIONS",
]);

/**
 * How a request ended, as the Diagnostics vocabulary says it. By the HTTP status when the server answered (409 is `conflicted`,
 * any other 4xx `refused`, 5xx `failed`, also when the client could not read the answer); a request cancelled by the person is
 * `cancelled` and one whose result was dropped because the Scope changed is `superseded`; no answer at all is `unavailable`; and
 * anything else that went wrong on this side (a body that broke, a response that does not match the contract, a write whose
 * outcome is unknown) is `failed`. A write whose outcome is unknown is not `lost`: in the Diagnostics `lost` names recording loss
 * (`recording.loss`, `lost_starts`), never the outcome of a request (L2, 2026-11-22 21:17, from candidate 15).
 */
export function requestOutcome({
  status,
  error,
  aborted = false,
}: {
  readonly status?: number | undefined;
  readonly error?: unknown;
  readonly aborted?: boolean;
}): Outcome {
  if (error === undefined) return fromStatus(status, "completed");
  const answered = status ?? httpFailureStatus(error);
  if (error instanceof HttpRefusal) return fromStatus(error.status, "failed");
  if (error instanceof ClientFailure) {
    switch (error.code) {
      case "cancelled":
        return "cancelled";
      case "stale_scope":
        return "superseded";
      case "auth_required":
        return "refused";
      case "server_required":
        return answered === undefined ? "unavailable" : "failed";
      case "request_too_large":
      case "incompatible_contract":
      case "invalid_response":
        return answered === undefined || answered < 400
          ? "failed"
          : fromStatus(answered, "failed");
      default:
        return "failed";
    }
  }
  return aborted ? "cancelled" : "failed";
}

function fromStatus(status: number | undefined, fallback: Outcome): Outcome {
  if (status === undefined) return fallback;
  if (status === 409) return "conflicted";
  if (status >= 400 && status < 500) return "refused";
  if (status >= 500) return "failed";
  return status >= 200 && status < 400 ? "completed" : fallback;
}

/**
 * The events of one request: `started` when it is dispatched, `headers` when the answer's headers arrive, `finished` when the call is
 * over, and `decoding` around the decode of the body. Each is sent once, in that order, and only after `started`; a request with no
 * request id, no observer or a method outside the vocabulary has none (so none can be joined to a server Span it does not name).
 * An observer that throws changes nothing.
 */
export function requestEvents(
  observer: RequestObserver | undefined,
  trace: RequestTrace | undefined,
  now: () => number = () => performance.now(),
) {
  if (observer === undefined || trace?.request_id === undefined)
    return undefined;
  const owned = trace;
  let begun: number | undefined;
  let headed = false;
  let ended = false;

  function clock() {
    try {
      const time = now();
      return Number.isFinite(time) && time >= 0 ? time : undefined;
    } catch {
      return undefined;
    }
  }
  function send(event: RequestEvent) {
    try {
      observer?.(event, owned);
    } catch {
      // A diagnostic observer cannot affect transport.
    }
  }
  const since = () => {
    const time = clock();
    return begun === undefined || time === undefined
      ? undefined
      : Math.max(0, time - begun);
  };

  return {
    started(method: string, pathname: string) {
      if (begun !== undefined || !methods.has(method)) return;
      const time = clock();
      if (time === undefined) return;
      begun = time;
      send({
        name: "request.started",
        method: method as Method,
        operation: routeOperation(method, pathname),
      });
    },
    headers(status: number) {
      const duration_ms = since();
      if (headed || ended || duration_ms === undefined) return;
      headed = true;
      send({ name: "request.headers", duration_ms, status });
    },
    finished(outcome: Outcome) {
      const duration_ms = since();
      if (ended || duration_ms === undefined) return;
      ended = true;
      send({ name: "request.finished", duration_ms, outcome });
    },
    /** Around the decode of the body: the returned function ends it, and only a decode that succeeded is reported. */
    decoding() {
      const start = clock();
      let done = false;
      return (completed: boolean) => {
        const time = clock();
        if (
          done ||
          !completed ||
          begun === undefined ||
          start === undefined ||
          time === undefined
        )
          return;
        done = true;
        send({
          name: "decode.finished",
          duration_ms: Math.max(0, time - start),
        });
      };
    },
  };
}

export type RequestEvents = NonNullable<ReturnType<typeof requestEvents>>;

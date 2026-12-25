import {
  answerSeconds,
  CONTRACT_MAJOR,
  CONTRACT_MAJOR_HEADER,
  TodoApi,
} from "@todo/contract";
import { untilAbort } from "./cancellation.ts";
import {
  ClientFailure,
  invalidResponse,
  RequestNotSent,
  serverRequired,
} from "./failures.ts";
import { type HttpHost, isWriteRequest, uploadMs } from "./http.ts";
import { routeLabel } from "./remote-address.ts";
import {
  discardBody,
  maxEventBytes as eventLimit,
  OversizedBody,
  ordinaryBody,
  SilentBody,
  takeRequestBytes,
} from "./response-body.ts";
import {
  carryPatches,
  carryStream,
  type Flight,
  isEventStream,
  readdress,
  wholeAnswer,
} from "./route-answer.ts";
import { impostor } from "./route-identity.ts";
import {
  connectionFailure,
  gatewayFailure,
  neverSent,
  type RouteFailure,
  type RouteTransport,
} from "./route-probe.ts";
import { strikesToRest } from "./route-rests.ts";
import { never, type Rungs } from "./route-rungs.ts";
import type { RemoteAuthState, RouteTimings, Rung } from "./route-types.ts";
import { heartbeatSilence } from "./stream-heartbeat.ts";

const maxAttempts = 3;
const signInPath = TodoApi.groups.signIn.endpoints.signIn.path;
const whoamiPath = TodoApi.groups.credentials.endpoints.whoami.path;

/** One request, over as many routes as it takes. */
export type Journey = {
  readonly request: Request;
  readonly write: boolean;
  readonly body: Uint8Array<ArrayBuffer> | undefined;
  readonly authorized: boolean;
  /** Carries the passphrase, so only a route that proves its host will do. */
  readonly secret: boolean;
  readonly answerMs: number;
  /** The routes that failed it. */
  readonly failed: Set<Rung>;
  attempts: number;
  last: ClientFailure;
};

/** Sends requests over the route that `choose` names, and decides what a failed attempt means. */
export function createJourneys({
  rungs,
  transport,
  timing,
  maxEventBytes = eventLimit,
  lifetime,
  choose,
  took,
  tired,
  opened,
  departed,
  landed,
  authorization,
}: {
  readonly rungs: Rungs;
  readonly transport: RouteTransport;
  readonly timing: RouteTimings;
  readonly maxEventBytes?: number | undefined;
  readonly lifetime: AbortSignal;
  /** The route for the next attempt. */
  readonly choose: (journey: Journey) => Promise<Rung>;
  /** A route served a request that another one had failed. */
  readonly took: (rung: Rung) => void;
  /** A route passes its checks and fails its requests, so it rests. */
  readonly tired: (rung: Rung) => void;
  /** A Patch stream has its first event. */
  readonly opened: (flight: Flight) => void;
  readonly departed: (flight: Flight) => void;
  readonly landed: (flight: Flight) => void;
  readonly authorization: (state: RemoteAuthState) => void;
}) {
  const blamed = new Map<Rung, number>();
  const trials = new Set<Promise<void>>();

  /**
   * Counts a failed request against its route when the route still passes its check. Requests that broke at the same
   * moment are one failure.
   */
  function blame({ rung, startedAt }: Flight, strikes: number) {
    if (
      rungs.all.length === 1 ||
      startedAt <= (blamed.get(rung) ?? Number.NEGATIVE_INFINITY)
    )
      return;
    blamed.set(rung, performance.now());
    const trial = rungs.ask(rung).then((passes) => {
      trials.delete(trial);
      if (
        passes &&
        !lifetime.aborted &&
        rungs.rests.strike(rung.route.url, strikes)
      )
        tired(rung);
    });
    trials.add(trial);
  }

  /**
   * Whether the host refuses the credential, as an address that proves nothing said. A stranger refuses it too, and
   * the person would be signed out for that. The certificate of a route names its address and not the database behind
   * it, so once the host is known by its id, only a route that gives this id now may see the credential.
   */
  async function confirmRefusal(request: Request) {
    const credential = request.headers.get("authorization") ?? "";
    const { confirmed_host_id } = rungs.memory();
    for (const rung of rungs.ranked().filter(({ proves }) => proves)) {
      if (confirmed_host_id !== null) {
        if (!rungs.isFresh(rung, false))
          await untilAbort(rungs.ask(rung), request.signal);
        if (rung.health?.host_id !== confirmed_host_id) continue;
      }
      const { route } = rung;
      const limit = AbortSignal.any([
        request.signal,
        lifetime,
        AbortSignal.timeout(timing.tunnelTimeoutMs),
      ]);
      try {
        const response = await untilAbort(
          transport(
            new Request(`${route.url}${whoamiPath}`, {
              headers: {
                Accept: "application/json",
                Authorization: credential,
              },
              redirect: "error",
              credentials: "omit",
              cache: "no-store",
              signal: limit,
            }),
            route,
          ),
          limit,
        );
        discardBody(response);
        if (!response.headers.has(CONTRACT_MAJOR_HEADER)) continue;
        if (response.status === 401) return "refused";
        if (response.ok) return "accepted";
      } catch {
        request.signal.throwIfAborted();
      }
    }
    return "unanswered";
  }

  /** Passes a refusal of the credential on only when the host itself refuses it. */
  async function assertRefused(
    request: Request,
    response: Response,
    rung: Rung,
  ) {
    const verdict = await confirmRefusal(request);
    if (verdict === "refused") return;
    discardBody(response);
    if (verdict === "accepted") {
      rung.answered = never;
      throw new ForeignAnswer(impostor);
    }
    throw told(
      new ClientFailure(
        { code: "server_required", exitCode: 1, httpStatus: 401 },
        `${routeLabel(rung.route)} ${rung.route.url} refused the credential, and no HTTPS route answers to confirm that. Try again when the HTTPS route is back.`,
      ),
    );
  }

  const http: HttpHost = async (request) => {
    const { pathname } = new URL(request.url);
    const body =
      takeRequestBytes(request) ??
      (request.body ? new Uint8Array(await request.arrayBuffer()) : undefined);
    const authorized = request.headers.has("authorization");
    if (authorized) authorization("unknown");
    return travel({
      request,
      body,
      authorized,
      write: isWriteRequest(request.method, pathname),
      secret: rungs.provers.length > 0 && pathname === signInPath,
      answerMs:
        answerSeconds(request.method, pathname) * 1000 +
        uploadMs(body?.byteLength ?? 0),
      failed: new Set(),
      attempts: Math.max(maxAttempts, rungs.all.length),
      last: serverRequired(),
    });
  };

  async function travel(journey: Journey): Promise<Response> {
    const { request, write } = journey;
    while (journey.attempts > 0) {
      journey.attempts -= 1;
      let rung: Rung;
      try {
        rung = await untilAbort(choose(journey), request.signal);
      } catch (error) {
        request.signal.throwIfAborted();
        throw told(error instanceof ClientFailure ? error : serverRequired());
      }
      const flight: Flight = {
        rung,
        startedAt: performance.now(),
        controller: new AbortController(),
        write,
        waiting: true,
        lost: false,
        expired: false,
        leaving: undefined,
        end: undefined,
      };
      const cancel = () => flight.controller.abort();
      const land = () => {
        request.signal.removeEventListener("abort", cancel);
        landed(flight);
      };
      request.signal.addEventListener("abort", cancel, { once: true });
      departed(flight);
      try {
        return await attempt(journey, flight, land);
      } catch (error) {
        land();
        request.signal.throwIfAborted();
        if (error instanceof RequestNotSent) throw error;
        missed(journey, flight, error);
        if (write && !neverSent(error)) throw error;
      }
    }
    throw told(journey.last);
  }

  /** What a failed attempt means for its route and for the next attempt. */
  function missed(journey: Journey, flight: Flight, error: unknown) {
    const { rung, startedAt } = flight;
    journey.failed.add(rung);
    rung.broken = true;
    // Another request may have had its answer meanwhile. If not, the next one asks the route first.
    if (rung.answered.at <= startedAt)
      rungs.fail(rung, failureOf(error, flight));
    // A request that ran out of time while the check passes is proof enough, and so is a stranger that passes it.
    const proof =
      flight.expired ||
      error instanceof SilentBody ||
      (error instanceof ForeignAnswer && error.failure === impostor);
    if (!flight.lost) blame(flight, proof ? strikesToRest : 1);
    journey.last = rungs.unreachable();
  }

  async function attempt(
    journey: Journey,
    flight: Flight,
    land: () => void,
  ): Promise<Response> {
    const { request, write, authorized, answerMs, failed } = journey;
    const { rung, controller } = flight;
    const deadline = setTimeout(() => {
      flight.expired = true;
      controller.abort();
    }, answerMs);
    let response: Response;
    try {
      response = await untilAbort(
        transport(
          readdress(request, rung.route, journey.body, flight),
          rung.route,
        ),
        controller.signal,
      );
    } finally {
      clearTimeout(deadline);
    }
    const major = response.headers.get(CONTRACT_MAJOR_HEADER);
    const patches =
      isEventStream(response) &&
      new URL(request.url).pathname.endsWith("/patches");
    const foreign =
      foreignAnswer(response.status, major, write) ??
      (patches && heartbeatSilence(response) === "malformed"
        ? malformedHeartbeat
        : undefined);
    if (foreign) {
      discardBody(response);
      throw new ForeignAnswer(foreign);
    }
    if (major !== null) {
      rung.answered = rungs.mark();
      const refused = response.status === 401;
      if (authorized && refused && !rung.proves && rungs.provers.length > 0)
        await assertRefused(request, response, rung);
      if (authorized) authorization(refused ? "rejected" : "accepted");
    }
    if (!isEventStream(response)) {
      const whole = await wholeAnswer(response, flight, ordinaryBody).catch(
        (error: unknown) => {
          throw error instanceof OversizedBody && !write
            ? told(
                invalidResponse(
                  `The answer is larger than ${error.maxBytes / 1024 / 1024} MiB.`,
                ),
              )
            : error;
        },
      );
      land();
      arrived(journey, rung);
      return whole;
    }
    flight.waiting = false;
    const broke = () => {
      rung.broken = true;
    };
    if (!patches) {
      arrived(journey, rung);
      return carryStream(response, flight, { landed: land, broke });
    }
    const alone = rungs.all.every(
      (other) => other === rung || failed.has(other),
    );
    return carryPatches(response, flight, {
      landed: land,
      broke,
      resumes: request.headers.has("last-event-id"),
      silenceMs: alone ? timing.silenceMs : timing.openingMs,
      maxEventBytes,
      opened() {
        arrived(journey, rung);
        opened(flight);
      },
      replace(error) {
        request.signal.throwIfAborted();
        // No other route is left, so the reader hears what is wrong instead of that no route answers.
        if (alone && error instanceof OversizedBody) throw error;
        missed(journey, flight, error);
        return travel(journey);
      },
    });
  }

  /** The passphrase says nothing about the route that other requests should use. */
  function arrived({ failed, secret }: Journey, rung: Rung) {
    if (failed.size > 0 && !secret && !failed.has(rung)) took(rung);
  }

  return {
    http,
    /** Resolves when it is known of each failed request whether its route is to blame. */
    async judged() {
      await Promise.all(trials);
    },
  };
}

/** Tells the caller more than that the host was not reached. */
const told = (failure: ClientFailure) =>
  new RequestNotSent(failure.message, failure);

/** Something else than the host answered the request. */
class ForeignAnswer extends Error {
  constructor(readonly failure: RouteFailure) {
    super(failure.message);
  }
}

const malformedHeartbeat: RouteFailure = {
  code: "not_todo",
  message:
    "The Patch stream at this address promised a heartbeat that cannot be read, as no Todo server does.",
};

/** Todo always sends its major, so an answer without one is a proxy's. Only a proxy limits the size of a request. */
function foreignAnswer(
  status: number,
  major: string | null,
  write: boolean,
): RouteFailure | undefined {
  if (major === null)
    return status === 413 ? undefined : gatewayFailure(status);
  return write || major === String(CONTRACT_MAJOR)
    ? undefined
    : {
        code: "incompatible_contract",
        message: "The server at this address speaks another contract major.",
      };
}

function failureOf(error: unknown, { controller }: Flight): RouteFailure {
  if (error instanceof ForeignAnswer) return error.failure;
  if (error instanceof SilentBody || controller.signal.aborted)
    return { code: "timeout", message: "The route stopped answering." };
  return connectionFailure(error);
}

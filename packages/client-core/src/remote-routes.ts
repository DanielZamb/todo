import { CONTRACT_MAJOR_HEADER, type Health, TodoApi } from "@todo/contract";
import { untilAbort } from "./cancellation.ts";
import {
  ClientFailure,
  invalidArgs,
  RequestNotSent,
  runtimeFailure,
  serverRequired,
} from "./failures.ts";
import { fetchHttp, type HttpHost, isWriteMethod } from "./http.ts";
import {
  parseRemoteRoute,
  type RemoteRoute,
  type RouteKind,
  routeLabel,
  routeProvesHost,
} from "./remote-address.ts";
import {
  attachRequestBytes,
  attachResponseBytes,
  discardBody,
  takeRequestBytes,
  takeResponseBytes,
} from "./response-body.ts";
import {
  connectionFailure,
  fromGateway,
  gatewayFailure,
  neverSent,
  noAnswer,
  type ProbeResult,
  probeRoute,
  type RouteFailure,
  type RouteTransport,
} from "./route-probe.ts";

/**
 * One remote host, several routes to it, one client.
 *
 * The client keeps one origin that names no address. Each request is sent over
 * the route in use, so its scope, its pending Intents and its Cursor outlive a
 * change of route. The first route has the highest priority.
 *
 * A read may be repeated on another route. A write may only be repeated when the
 * failure proves that the host never received it; then it goes out again byte for
 * byte, with the same expected Version and the same `external_id`. Any other
 * failed write stays a write with an unknown outcome, as it is for a local server.
 *
 * The Owner passphrase goes only to an address that proves which host answers, when
 * the host has one. Everything else may use a plain HTTP address of the LAN.
 */
export const remoteOrigin = "http://remote-host.invalid";

export type RouteTimings = {
  /** The longest a direct address may take to answer. */
  readonly directTimeoutMs: number;
  /** The longest an address behind a tunnel or on the internet may take. */
  readonly tunnelTimeoutMs: number;
  /** How long an answer from a lower route waits for a higher one. */
  readonly graceMs: number;
  /** The same wait when the lower route is the one that worked last time. */
  readonly rememberedGraceMs: number;
  /** After this long without an answer, a read asks the route before it relies on it. */
  readonly readFreshMs: number;
  /** The same for a write. It is shorter, because a lost write cannot be repeated. */
  readonly writeFreshMs: number;
  /** How often an open request asks whether its route still answers. */
  readonly watchMs: number;
  /** The same while a request still waits for its headers. */
  readonly stallMs: number;
  /** The shortest time between two searches that found no route. */
  readonly retryMs: number;
};

const defaultTimings: RouteTimings = {
  directTimeoutMs: 1_500,
  tunnelTimeoutMs: 5_000,
  graceMs: 400,
  rememberedGraceMs: 150,
  readFreshMs: 15_000,
  writeFreshMs: 2_000,
  watchMs: 10_000,
  stallMs: 4_000,
  retryMs: 1_000,
};

const maxAttempts = 3;
const signInPath = TodoApi.groups.signIn.endpoints.signIn.path;

export type RemoteAuthState = "none" | "unknown" | "accepted" | "rejected";

export type RouteState =
  | { readonly state: "untried" }
  | {
      readonly state: "reachable";
      readonly latency_ms: number;
      readonly build: string;
      readonly checked_at: string;
    }
  | {
      readonly state: "failed";
      readonly code: RouteFailure["code"];
      readonly message: string;
      readonly checked_at: string;
    };

export type RouteReport = {
  readonly position: number;
  readonly url: string;
  readonly kind: RouteKind;
  readonly label: string;
  readonly active: boolean;
  readonly check: RouteState;
};

export type RouteChange = {
  readonly from: string | null;
  readonly to: string;
  readonly reason: "connected" | "failover" | "upgrade";
  readonly at: string;
};

export type RouteDiagnostics = {
  /** The address in use, or null while no route answers. */
  readonly active: string | null;
  readonly auth: RemoteAuthState;
  readonly routes: readonly RouteReport[];
  readonly last_change: RouteChange | null;
};

/** What a later run should know: where to start, and which build a proven route reported. */
export type RouteMemory = {
  readonly last_route: string | null;
  readonly confirmed_build: string | null;
};

export type RouteLadderOptions = {
  /** Addresses in order of priority. */
  readonly routes: readonly string[];
  readonly memory?: RouteMemory;
  readonly transport?: RouteTransport;
  readonly timings?: Partial<RouteTimings>;
  /** Told when the memory changes, so that the owner of the ladder can keep it. */
  readonly remember?: (memory: RouteMemory) => void;
  readonly now?: () => number;
};

type Rung = {
  readonly route: RemoteRoute;
  state: RouteState;
  health: Health | undefined;
  answeredAt: number;
  asking: Promise<boolean> | undefined;
};

type Flight = {
  readonly rung: Rung;
  readonly startedAt: number;
  readonly controller: AbortController;
  waiting: boolean;
  /** Ends an open Patch stream, which then resumes from its Cursor on the new route. */
  end: (() => void) | undefined;
};

export type RouteLadder = ReturnType<typeof createRouteLadder>;

export function createRouteLadder({
  routes,
  memory,
  transport = (request) => fetchHttp(request, isWriteMethod(request.method)),
  timings,
  remember,
  now = Date.now,
}: RouteLadderOptions) {
  const timing = { ...defaultTimings, ...timings };
  const rungs: readonly Rung[] = routes.map((url) => ({
    route: parseRemoteRoute(url),
    state: { state: "untried" },
    health: undefined,
    answeredAt: Number.NEGATIVE_INFINITY,
    asking: undefined,
  }));
  if (rungs.length === 0) throw invalidArgs("A remote host needs a route.");
  const provers = rungs.filter(({ route }) => routeProvesHost(route));
  const listeners = new Set<() => void>();
  const flights = new Set<Flight>();
  const lifetime = new AbortController();
  let kept: RouteMemory = memory ?? { last_route: null, confirmed_build: null };
  let active: Rung | undefined;
  let auth: RemoteAuthState = "none";
  let lastChange: RouteChange | null = null;
  let selection: Promise<Rung> | undefined;
  let looking: Promise<void> | undefined;
  let failedAt = Number.NEGATIVE_INFINITY;
  let watch:
    | { readonly due: number; readonly timer: ReturnType<typeof setTimeout> }
    | undefined;
  let diagnostics: RouteDiagnostics | undefined;

  function changed() {
    diagnostics = undefined;
    for (const listener of listeners) listener();
  }

  function keep(next: RouteMemory) {
    if (
      next.last_route === kept.last_route &&
      next.confirmed_build === kept.confirmed_build
    )
      return;
    kept = next;
    remember?.(next);
  }

  const timeoutOf = ({ route }: Rung) =>
    route.kind === "loopback" || route.kind === "lan"
      ? timing.directTimeoutMs
      : timing.tunnelTimeoutMs;

  function record(rung: Rung, result: ProbeResult) {
    const checked_at = new Date(now()).toISOString();
    if (result.state === "reachable") {
      const { build } = result.health;
      rung.health = result.health;
      rung.answeredAt = performance.now();
      rung.state = {
        state: "reachable",
        latency_ms: Math.round(result.latency_ms * 10) / 10,
        build,
        checked_at,
      };
      if (routeProvesHost(rung.route))
        keep({ ...kept, confirmed_build: build });
    } else fail(rung, result.failure);
    changed();
  }

  function fail(rung: Rung, { code, message }: RouteFailure) {
    rung.health = undefined;
    rung.answeredAt = Number.NEGATIVE_INFINITY;
    rung.state = {
      state: "failed",
      code,
      message,
      checked_at: new Date(now()).toISOString(),
    };
  }

  async function probe(rung: Rung, signal: AbortSignal) {
    const result = await probeRoute(
      rung.route,
      transport,
      timeoutOf(rung),
      signal,
    );
    if (!signal.aborted) record(rung, result);
    return result;
  }

  /**
   * Another network can give a LAN address to a stranger, and the credential would
   * go there. So an address that proves nothing must report the build that a route
   * with a certificate reports, when the host has such a route.
   */
  function identity(
    rung: Rung,
    settled: (rung: Rung) => boolean,
    hurry: boolean,
  ): "same" | "wait" | "different" {
    const build = rung.health?.build;
    if (routeProvesHost(rung.route) || provers.length === 0) return "same";
    const proven = provers.find((other) => settled(other) && other.health);
    if (proven) return proven.health?.build === build ? "same" : "different";
    if (build === kept.confirmed_build) return "same";
    const open = provers.some((other) => !settled(other));
    if (kept.confirmed_build === null) return open && !hurry ? "wait" : "same";
    return open ? "wait" : "different";
  }

  const stranger: RouteFailure = {
    code: "different_server",
    message:
      "A Todo server answered with another build than the one confirmed over HTTPS, so it can be another host. Reach the host once over its HTTPS route to confirm a new build.",
  };

  /** Asks every route at once and settles on the highest one that answers in time. */
  function search(complete: boolean): Promise<Rung> {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    if (lifetime.signal.aborted) cancel();
    else lifetime.signal.addEventListener("abort", cancel, { once: true });
    const settled = new Set<Rung>();
    const remembered = kept.last_route;
    let grace: ReturnType<typeof setTimeout> | undefined;
    let hurry = false;
    const started = performance.now();
    return new Promise<Rung>((resolve, reject) => {
      const close = () => {
        clearTimeout(grace);
        lifetime.signal.removeEventListener("abort", cancel);
        controller.abort();
      };
      const isSettled = (rung: Rung) => settled.has(rung);
      const decide = () => {
        if (controller.signal.aborted) return;
        if (complete && settled.size < rungs.length) return;
        for (const rung of rungs) {
          if (!settled.has(rung)) {
            if (hurry) continue;
            return;
          }
          if (!rung.health) continue;
          const same = identity(rung, isSettled, hurry);
          if (same === "wait") {
            if (hurry) continue;
            return;
          }
          if (same === "different") {
            fail(rung, stranger);
            changed();
            continue;
          }
          for (const late of rungs)
            if (!settled.has(late) && rungs.indexOf(late) < rungs.indexOf(rung))
              fail(late, noAnswer(performance.now() - started));
          close();
          resolve(rung);
          return;
        }
        if (settled.size < rungs.length) return;
        close();
        reject(unreachable());
      };
      for (const rung of rungs)
        void probe(rung, controller.signal).then((result) => {
          if (controller.signal.aborted) {
            if (lifetime.signal.aborted) reject(closed());
            return;
          }
          settled.add(rung);
          if (result.state === "reachable" && !complete && !grace)
            grace = setTimeout(
              () => {
                hurry = true;
                decide();
              },
              rung.route.url === remembered
                ? timing.rememberedGraceMs
                : timing.graceMs,
            );
          decide();
        });
    });
  }

  const closed = () => serverRequired("The remote host was disconnected.");

  function unreachable(): ClientFailure {
    const text = rungs.map(describe).join(" ");
    return rungs.some(
      ({ state }) =>
        state.state === "failed" && state.code === "incompatible_contract",
    )
      ? runtimeFailure("incompatible_contract", text)
      : serverRequired(`Could not reach the Todo server on any route. ${text}`);
  }

  function describe({ route, state }: Rung) {
    return `${routeLabel(route)} ${route.url}: ${state.state === "failed" ? state.message : "Not tried."}`;
  }

  function use(rung: Rung) {
    const from = lastChange?.to ?? null;
    active = rung;
    if (from !== rung.route.url)
      lastChange = {
        from,
        to: rung.route.url,
        reason:
          from === null
            ? "connected"
            : rungs.indexOf(rung) <
                rungs.findIndex(({ route }) => route.url === from)
              ? "upgrade"
              : "failover",
        at: new Date(now()).toISOString(),
      };
    keep({ ...kept, last_route: rung.route.url });
    // A stream can move at once. A request that waits for its answer stays where it is.
    for (const flight of flights) if (flight.rung !== rung) flight.end?.();
    changed();
  }

  function lose(rung: Rung) {
    if (active === rung) active = undefined;
    for (const flight of flights) {
      if (flight.rung !== rung) continue;
      if (flight.end) flight.end();
      else flight.controller.abort();
    }
    changed();
  }

  function select(complete = false): Promise<Rung> {
    selection ??= (async () => {
      try {
        const wait = failedAt + timing.retryMs - performance.now();
        if (!complete && wait > 0) await pause(wait, lifetime.signal);
        const rung = await search(complete);
        use(rung);
        failedAt = Number.NEGATIVE_INFINITY;
        return rung;
      } catch (error) {
        active = undefined;
        failedAt = performance.now();
        changed();
        throw error;
      } finally {
        selection = undefined;
      }
    })();
    return selection;
  }

  /** The route for the next request, asked first when its last answer is too old to rely on. */
  async function current(write: boolean): Promise<Rung> {
    if (lifetime.signal.aborted) throw closed();
    const rung = active;
    if (!rung) return select();
    const age = performance.now() - rung.answeredAt;
    if (age <= (write ? timing.writeFreshMs : timing.readFreshMs)) return rung;
    rung.asking ??= answers(rung, 1).finally(() => {
      rung.asking = undefined;
    });
    if (await rung.asking) return rung;
    // Its open requests are left alone: the watch decides whether the route is lost.
    return active !== undefined && active !== rung ? active : select();
  }

  /** The highest route that proves its host, for the one request that carries the passphrase. */
  async function proven(): Promise<Rung> {
    for (const rung of provers) if (await answers(rung, 1)) return rung;
    if (lifetime.signal.aborted) throw closed();
    changed();
    throw serverRequired(
      `Signing in sends the Owner passphrase, so it waits for a route that proves which host answers. ${provers.map(describe).join(" ")}`,
    );
  }

  async function answers(rung: Rung, attempts: number) {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const result = await probe(rung, lifetime.signal);
      if (lifetime.signal.aborted) return false;
      if (result.state === "reachable") {
        if (identity(rung, () => true, true) !== "different") return true;
        fail(rung, stranger);
        return false;
      }
      // One late answer is not a lost route, but a refused connection is.
      if (result.failure.code !== "timeout") return false;
    }
    return false;
  }

  function schedule() {
    if (lifetime.signal.aborted || flights.size === 0) {
      clearTimeout(watch?.timer);
      watch = undefined;
      return;
    }
    const delay = [...flights].some(({ waiting }) => waiting)
      ? timing.stallMs
      : timing.watchMs;
    const due = performance.now() + delay;
    if (watch && watch.due <= due) return;
    clearTimeout(watch?.timer);
    watch = {
      due,
      timer: setTimeout(() => {
        watch = undefined;
        void look().finally(schedule);
      }, delay),
    };
  }

  /** Leaves a route that stopped answering, and returns to a higher one that answers again. */
  function look() {
    looking ??= lookOnce().finally(() => {
      looking = undefined;
    });
    return looking;
  }

  async function lookOnce() {
    const rung = active;
    const used = new Set([...flights].map((flight) => flight.rung));
    if (rung) used.add(rung);
    await Promise.all(
      [...used].map(async (one) => {
        if (!(await answers(one, 2))) lose(one);
      }),
    );
    if (!rung || active !== rung) return;
    const higher = rungs.slice(0, rungs.indexOf(rung));
    await Promise.all(higher.map((other) => probe(other, lifetime.signal)));
    if (active !== rung || lifetime.signal.aborted) return;
    for (const other of higher) {
      if (!other.health) continue;
      if (identity(other, () => true, true) === "different") {
        fail(other, stranger);
        changed();
        continue;
      }
      use(other);
      return;
    }
  }

  const http: HttpHost = async (request) => {
    const write = isWriteMethod(request.method);
    const attached = takeRequestBytes(request);
    const body =
      attached ??
      (request.body ? new Uint8Array(await request.arrayBuffer()) : undefined);
    const authorized = request.headers.has("authorization");
    const secret =
      provers.length > 0 && new URL(request.url).pathname === signInPath;
    if (authorized && auth === "none") {
      auth = "unknown";
      changed();
    }
    let last: ClientFailure = serverRequired();
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      let rung: Rung;
      try {
        rung = await untilAbort(
          secret ? proven() : current(write),
          request.signal,
        );
      } catch (error) {
        request.signal.throwIfAborted();
        const failure =
          error instanceof ClientFailure ? error : serverRequired();
        throw new RequestNotSent(failure.message, failure);
      }
      const flight: Flight = {
        rung,
        startedAt: performance.now(),
        controller: new AbortController(),
        waiting: true,
        end: undefined,
      };
      const cancel = () => flight.controller.abort();
      const land = () => {
        request.signal.removeEventListener("abort", cancel);
        flights.delete(flight);
        schedule();
      };
      request.signal.addEventListener("abort", cancel, { once: true });
      flights.add(flight);
      schedule();
      try {
        const response = await untilAbort(
          transport(readdress(request, rung.route, body, flight), rung.route),
          flight.controller.signal,
        );
        if (fromGateway(response)) {
          discardBody(response);
          throw new GatewayAnswer(response.status);
        }
        flight.waiting = false;
        rung.answeredAt = performance.now();
        if (authorized && response.headers.has(CONTRACT_MAJOR_HEADER)) {
          const next = response.status === 401 ? "rejected" : "accepted";
          if (auth !== next) {
            auth = next;
            changed();
          }
        }
        return carry(response, flight, land);
      } catch (error) {
        land();
        request.signal.throwIfAborted();
        // Another request may have had its answer meanwhile. If not, the next one asks the route first.
        if (rung.answeredAt <= flight.startedAt) {
          fail(
            rung,
            error instanceof GatewayAnswer
              ? gatewayFailure(error.status)
              : flight.controller.signal.aborted
                ? { code: "timeout", message: "The route stopped answering." }
                : connectionFailure(error),
          );
          changed();
        }
        if (write && !neverSent(error)) throw error;
        last = unreachable();
      }
    }
    throw new RequestNotSent(last.message, last);
  };

  return {
    http,
    /** Finds the highest route that answers. With `complete`, it waits for every route to report. */
    async connect({
      signal,
      complete = false,
    }: {
      readonly signal?: AbortSignal;
      readonly complete?: boolean;
    } = {}) {
      const pending = select(complete);
      const { route, health } = await (signal
        ? untilAbort(pending, signal)
        : pending);
      if (!health) throw unreachable();
      return { route, health };
    },
    /** Looks at the routes now, for example after the computer wakes, instead of at the next turn. */
    check: () => (active ? look() : select().then(() => undefined)),
    diagnostics(): RouteDiagnostics {
      diagnostics ??= {
        active: active?.route.url ?? null,
        auth,
        routes: rungs.map((rung, index) => ({
          position: index + 1,
          url: rung.route.url,
          kind: rung.route.kind,
          label: routeLabel(rung.route),
          active: rung === active,
          check: rung.state,
        })),
        last_change: lastChange,
      };
      return diagnostics;
    },
    memory: () => kept,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    close() {
      lifetime.abort();
      active = undefined;
      clearTimeout(watch?.timer);
      watch = undefined;
      for (const flight of flights) flight.controller.abort();
    },
  };
}

class GatewayAnswer extends Error {
  constructor(readonly status: number) {
    super("A proxy answered for the host.");
  }
}

/** The same request to another address. Nothing else about it may differ. */
function readdress(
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

/** Hands the answer on, and keeps its flight known until the body has ended. */
function carry(response: Response, flight: Flight, land: () => void) {
  const bytes = takeResponseBytes(response);
  if (bytes !== undefined || response.body === null) {
    if (bytes !== undefined) attachResponseBytes(response, bytes);
    land();
    return response;
  }
  const reader = response.body.getReader();
  const { signal } = flight.controller;
  const stream =
    response.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("text/event-stream") === true;
  let open = true;
  const finish = () => {
    if (!open) return false;
    open = false;
    flight.end = undefined;
    land();
    return true;
  };
  const release = () => {
    void reader.cancel().catch(() => {});
    flight.controller.abort();
  };
  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const interrupted = () => {
          if (!finish()) return;
          controller.error(new Error("The route to the host was lost."));
          release();
        };
        if (signal.aborted) interrupted();
        else signal.addEventListener("abort", interrupted, { once: true });
        if (stream)
          flight.end = () => {
            if (!finish()) return;
            controller.close();
            release();
          };
      },
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (!open) return;
          if (done) {
            finish();
            controller.close();
          } else controller.enqueue(value);
        } catch (error) {
          if (!finish()) return;
          controller.error(error);
          release();
        }
      },
      cancel() {
        finish();
        release();
      },
    },
    { highWaterMark: 0 },
  );
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    if (signal.aborted) finish();
    else signal.addEventListener("abort", finish, { once: true });
  });
}

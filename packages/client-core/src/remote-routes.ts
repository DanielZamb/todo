import { untilAbort } from "./cancellation.ts";
import { serverRequired } from "./failures.ts";
import { fetchHttp, isWriteMethod } from "./http.ts";
import { routeLabel } from "./remote-address.ts";
import type { Flight } from "./route-answer.ts";
import { createJourneys, type Journey } from "./route-journey.ts";
import { createRungs } from "./route-rungs.ts";
import { disconnected, searchRoutes } from "./route-search.ts";
import {
  defaultTimings,
  type RemoteAuthState,
  type RouteChange,
  type RouteDiagnostics,
  type RouteLadderOptions,
  type Rung,
} from "./route-types.ts";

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
 * A route that failed a request is not asked again by that request while another
 * one can be. One that keeps passing its checks and failing requests rests.
 *
 * The Owner passphrase goes only to an address that proves which host answers, when
 * the host has one. Everything else may use a plain HTTP address of the LAN, once
 * such an address has confirmed who the host is.
 */
export const remoteOrigin = "http://remote-host.invalid";

export type RouteLadder = ReturnType<typeof createRouteLadder>;

export function createRouteLadder({
  routes,
  memory,
  transport = (request) => fetchHttp(request, isWriteMethod(request.method)),
  timings,
  maxEventBytes,
  remember,
  rests,
  rested,
  now = Date.now,
}: RouteLadderOptions) {
  const timing = { ...defaultTimings, ...timings };
  const listeners = new Set<() => void>();
  const flights = new Set<Flight>();
  const lifetime = new AbortController();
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

  const rungs = createRungs({
    routes,
    memory,
    remember,
    storedRests: rests,
    rested,
    transport,
    timing,
    now,
    lifetime: lifetime.signal,
    changed,
  });

  const { http, judged } = createJourneys({
    rungs,
    transport,
    timing,
    maxEventBytes,
    lifetime: lifetime.signal,
    choose: (journey) => (journey.secret ? proven(journey) : current(journey)),
    took(rung) {
      if (active !== rung) use(rung);
    },
    tired(rung) {
      if (active === rung) active = undefined;
      changed();
    },
    opened(flight) {
      // Another route took over meanwhile, and the stream resumes there from its first Cursor.
      if (active && active !== flight.rung) flight.end?.();
    },
    departed(flight) {
      flights.add(flight);
      schedule();
    },
    landed(flight) {
      clearTimeout(flight.leaving);
      flights.delete(flight);
      schedule();
    },
    authorization(next) {
      if (auth === next || (next === "unknown" && auth !== "none")) return;
      auth = next;
      changed();
    },
  });

  function changed() {
    diagnostics = undefined;
    for (const listener of listeners) listener();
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
            : rungs.all.indexOf(rung) <
                rungs.all.findIndex(({ route }) => route.url === from)
              ? "upgrade"
              : "failover",
        at: new Date(now()).toISOString(),
      };
    rungs.keep({ ...rungs.memory(), last_route: rung.route.url });
    // A stream can move at once. A request that waits for its answer stays where it is.
    for (const flight of flights) if (flight.rung !== rung) flight.end?.();
    changed();
  }

  function lose(rung: Rung) {
    if (active === rung) active = undefined;
    for (const flight of flights) {
      if (flight.rung !== rung) continue;
      flight.lost = true;
      if (flight.end) flight.end();
      // Its own connection is about to say whether it arrived. Ended now, nobody would ever know.
      else if (flight.write)
        flight.leaving ??= setTimeout(
          () => flight.controller.abort(),
          timing.graceMs,
        );
      else flight.controller.abort();
    }
    changed();
  }

  function select(complete = false): Promise<Rung> {
    selection ??= (async () => {
      try {
        const wait = failedAt + timing.retryMs - performance.now();
        if (!complete && wait > 0) await pause(wait, lifetime.signal);
        const rung = await searchRoutes(rungs, {
          complete,
          timing,
          lifetime: lifetime.signal,
        });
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

  /** The route for the next attempt. One that already failed this request is used again only when no other answers. */
  async function current({ write, failed }: Journey): Promise<Rung> {
    if (lifetime.signal.aborted) throw disconnected();
    for (let rung = active; rung && !failed.has(rung); rung = active) {
      if (rungs.isFresh(rung, write)) return rung;
      const passes = await rungs.ask(rung);
      // Another route may have taken its place meanwhile, and must be fresh in its turn.
      if (active !== rung) continue;
      if (passes) return rung;
      // Its open requests are left alone: the watch decides whether the route is lost.
      break;
    }
    if (failed.size === 0) return select();
    const others = rungs.ranked().filter((other) => !failed.has(other));
    return (await rungs.firstOf(others)) ?? select();
  }

  /** The highest route that proves its host, for the one request that carries the passphrase. */
  async function proven({ failed }: Journey): Promise<Rung> {
    const order = rungs.ranked().filter(({ proves }) => proves);
    const rung =
      (await rungs.firstOf(order.filter((other) => !failed.has(other)))) ??
      (await rungs.firstOf(order.filter((other) => failed.has(other))));
    if (rung) return rung;
    if (lifetime.signal.aborted) throw disconnected();
    throw serverRequired(
      `Signing in sends the Owner passphrase, so it waits for a route that proves which host answers. ${rungs.provers.map(rungs.describe).join(" ")}`,
    );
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
        if (!(await rungs.answers(one, 2))) lose(one);
      }),
    );
    if (!active && flights.size > 0 && !lifetime.signal.aborted) {
      await select().catch(() => {});
      return;
    }
    if (!rung || active !== rung) return;
    const order = rungs.ranked();
    const higher = order.slice(0, order.indexOf(rung));
    await Promise.all(higher.map(rungs.ask));
    if (active !== rung || lifetime.signal.aborted) return;
    const better = higher.find(rungs.isHost);
    if (better) use(better);
  }

  /** Asks the routes below the one in use as well. Only a person's own check needs to know about those. */
  async function lookBelow(rung: Rung) {
    const order = rungs.ranked();
    await Promise.all(order.slice(order.indexOf(rung) + 1).map(rungs.ask));
  }

  return {
    http,
    /** Finds the highest route that answers. With `complete`, it then waits for every route to report. */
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
      if (!health) throw rungs.unreachable();
      return { route, health };
    },
    /** Looks at every route now, for a button or after the computer wakes, instead of at the next turn. */
    async check() {
      if (active) await Promise.all([look(), lookBelow(active)]);
      else await select();
    },
    diagnostics(): RouteDiagnostics {
      diagnostics ??= {
        active: active?.route.url ?? null,
        auth,
        routes: rungs.all.map((rung, index) => {
          const until = rungs.rests.until(rung.route.url);
          return {
            position: index + 1,
            url: rung.route.url,
            kind: rung.route.kind,
            label: routeLabel(rung.route),
            active: rung === active,
            check: rung.state,
            ...(until !== null && {
              avoided_until: new Date(until).toISOString(),
            }),
          };
        }),
        last_change: lastChange,
      };
      return diagnostics;
    },
    memory: rungs.memory,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    close,
    /** Closes too, but first finds out whether a route failed that should rest, for a process that ends now. */
    async finish() {
      await Promise.race([
        judged(),
        pause(timing.directTimeoutMs, lifetime.signal),
      ]);
      close();
    },
  };

  function close() {
    lifetime.abort();
    active = undefined;
    clearTimeout(watch?.timer);
    watch = undefined;
    for (const flight of flights) flight.controller.abort();
  }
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

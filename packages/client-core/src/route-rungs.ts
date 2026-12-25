import type { ClientFailure } from "./failures.ts";
import { invalidArgs, runtimeFailure, serverRequired } from "./failures.ts";
import {
  parseRemoteRoute,
  routeLabel,
  routeProvesHost,
} from "./remote-address.ts";
import { confirm, isConfirmed, unconfirmed } from "./route-identity.ts";
import {
  type ProbeResult,
  probeRoute,
  type RouteFailure,
  type RouteTransport,
} from "./route-probe.ts";
import { routeRests } from "./route-rests.ts";
import {
  emptyRouteMemory,
  type Mark,
  type RouteLadderOptions,
  type RouteMemory,
  type RouteTimings,
  type Rung,
} from "./route-types.ts";

export const never: Mark = {
  at: Number.NEGATIVE_INFINITY,
  wall: Number.NEGATIVE_INFINITY,
};

export type Rungs = ReturnType<typeof createRungs>;

/** The routes of one host in order of priority: who answered there, how long ago, and which of them rest. */
export function createRungs({
  routes,
  memory,
  remember,
  storedRests,
  rested,
  transport,
  timing,
  now,
  lifetime,
  changed,
}: {
  readonly routes: readonly string[];
  readonly memory: RouteMemory | undefined;
  readonly remember: RouteLadderOptions["remember"];
  readonly storedRests: RouteLadderOptions["rests"];
  readonly rested: RouteLadderOptions["rested"];
  readonly transport: RouteTransport;
  readonly timing: RouteTimings;
  readonly now: () => number;
  readonly lifetime: AbortSignal;
  readonly changed: () => void;
}) {
  const rungs: readonly Rung[] = routes.map((url) => {
    const route = parseRemoteRoute(url);
    return {
      route,
      proves: routeProvesHost(route),
      state: { state: "untried" },
      health: undefined,
      answered: never,
      verified: never,
      broken: false,
      compatible: false,
      asking: undefined,
    };
  });
  if (rungs.length === 0) throw invalidArgs("A remote host needs a route.");
  const provers = rungs.filter(({ proves }) => proves);
  const rests = routeRests({
    stored: storedRests,
    restMs: timing.restMs,
    now,
    changed: (next) => rested?.(next),
  });
  let kept: RouteMemory = { ...emptyRouteMemory, ...memory };

  function keep(next: RouteMemory) {
    if (
      next.last_route === kept.last_route &&
      next.confirmed_host_id === kept.confirmed_host_id &&
      next.confirmed_build === kept.confirmed_build
    )
      return;
    kept = next;
    remember?.(next);
  }

  const mark = (): Mark => ({ at: performance.now(), wall: now() });
  const age = ({ at, wall }: Mark) =>
    Math.max(performance.now() - at, Math.abs(now() - wall));

  /** In order of priority, with the routes that rest after all others. */
  function ranked() {
    const resting = rungs.filter(({ route }) => rests.until(route.url));
    return resting.length === 0
      ? rungs
      : [...rungs.filter((rung) => !resting.includes(rung)), ...resting];
  }

  function record(rung: Rung, result: ProbeResult) {
    if (result.state === "reachable") {
      const heard = mark();
      rung.health = result.health;
      rung.answered = heard;
      rung.verified = heard;
      rung.broken = false;
      rung.compatible = true;
      rung.state = {
        state: "reachable",
        latency_ms: Math.round(result.latency_ms * 10) / 10,
        build: result.health.build,
        checked_at: new Date(now()).toISOString(),
      };
      if (rung.proves) keep(confirm(kept, result.health));
      changed();
    } else {
      fail(rung, result.failure);
      // It is down and not half dead, so it must be used again as soon as it is back.
      rests.clear(rung.route.url);
    }
  }

  function fail(rung: Rung, { code, message }: RouteFailure) {
    rung.health = undefined;
    rung.answered = never;
    rung.verified = never;
    rung.state = {
      state: "failed",
      code,
      message,
      checked_at: new Date(now()).toISOString(),
    };
    changed();
  }

  async function probe(rung: Rung, signal: AbortSignal) {
    const { kind } = rung.route;
    const result = await probeRoute(
      rung.route,
      transport,
      kind === "loopback" || kind === "lan"
        ? timing.directTimeoutMs
        : timing.tunnelTimeoutMs,
      signal,
    );
    if (!signal.aborted) record(rung, result);
    return result;
  }

  /** Whether the last health answer came from the host. An address alone has nothing to compare it with. */
  const isHost = ({ proves, health }: Rung) =>
    health !== undefined &&
    (proves || provers.length === 0 || isConfirmed(kept, health));

  function refuseStranger(rung: Rung) {
    if (rung.health) fail(rung, unconfirmed(kept, rung.health));
  }

  async function answers(rung: Rung, attempts: number) {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const result = await probe(rung, lifetime);
      if (lifetime.aborted) return false;
      if (result.state === "reachable") {
        if (isHost(rung)) return true;
        refuseStranger(rung);
        return false;
      }
      // One late answer is not a lost route, but a refused connection is.
      if (result.failure.code !== "timeout") return false;
    }
    return false;
  }

  /** Asks a route once, however many requests want to know. */
  function ask(rung: Rung) {
    rung.asking ??= answers(rung, 1).finally(() => {
      rung.asking = undefined;
    });
    return rung.asking;
  }

  function describe({ route, state }: Rung) {
    const text =
      state.state === "failed"
        ? state.message
        : state.state === "reachable"
          ? "It passes its check and failed the request."
          : "Not tried.";
    return `${routeLabel(route)} ${route.url}: ${text}`;
  }

  return {
    all: rungs,
    provers,
    rests,
    ranked,
    memory: () => kept,
    keep,
    mark,
    fail,
    probe,
    isHost,
    refuseStranger,
    answers,
    ask,
    describe,
    /** Whether a request may go out at once, or must first ask who is there. */
    isFresh(rung: Rung, write: boolean) {
      const window = write ? timing.writeFreshMs : timing.readFreshMs;
      if (rung.broken || !isHost(rung)) return false;
      return rung.proves
        ? age(rung.answered) <= window
        : age(rung.verified) <= Math.min(window, timing.unprovenFreshMs);
    },
    /** The first of `candidates` that answers. All are asked at once, so a silent one costs its own time only. */
    async firstOf(candidates: readonly Rung[]) {
      const asked = candidates.map((rung) => ({ rung, answer: ask(rung) }));
      for (const { rung, answer } of asked) if (await answer) return rung;
      return undefined;
    },
    unreachable(): ClientFailure {
      const text = rungs.map(describe).join(" ");
      const foreign = ({ state }: Rung) =>
        state.state === "failed" && state.code === "incompatible_contract";
      // A foreign service at one address says nothing about a host that was understood at another.
      return rungs.some(foreign) &&
        !rungs.some((rung) => rung.compatible && !foreign(rung))
        ? runtimeFailure("incompatible_contract", text)
        : serverRequired(
            `Could not reach the Todo server on any route. ${text}`,
          );
    },
  };
}

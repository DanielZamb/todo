import type { Health } from "@todo/contract";
import type { RemoteRoute, RouteKind } from "./remote-address.ts";
import type { RouteFailure, RouteTransport } from "./route-probe.ts";
import type { RouteRests } from "./route-rests.ts";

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
  /**
   * The longest that a plain HTTP address counts as the confirmed host after its last health answer, for reads and
   * writes alike. Another computer can have the address a moment later, and the credential would go there.
   */
  readonly unprovenFreshMs: number;
  /** How often an open request asks whether its route still answers. */
  readonly watchMs: number;
  /** The same while a request still waits for its headers. */
  readonly stallMs: number;
  /** The shortest time between two searches that found no route. */
  readonly retryMs: number;
  /** The longest silence inside an ordinary answer. */
  readonly silenceMs: number;
  /** The longest silence of a Patch stream until its first event is whole, while another route could take over. */
  readonly openingMs: number;
  /** How long a route that passes its checks and fails requests comes last. */
  readonly restMs: number;
};

export const defaultTimings: RouteTimings = {
  directTimeoutMs: 1_500,
  tunnelTimeoutMs: 5_000,
  graceMs: 400,
  rememberedGraceMs: 150,
  readFreshMs: 15_000,
  writeFreshMs: 2_000,
  unprovenFreshMs: 2_000,
  watchMs: 10_000,
  stallMs: 4_000,
  retryMs: 1_000,
  silenceMs: 15_000,
  openingMs: 3_000,
  restMs: 60_000,
};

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
  /** Until when the route comes last, because it passed its checks and failed requests. */
  readonly avoided_until?: string;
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

/** What a later run should know: where to start, and who a route with a certificate said the host is. */
export type RouteMemory = {
  readonly last_route: string | null;
  /** The host's own name for its database. Null until HTTPS gave it, and for a server that has none. */
  readonly confirmed_host_id: string | null;
  /** The build that came with it. It stands in for the name only where the server gives none. */
  readonly confirmed_build: string | null;
};

export const emptyRouteMemory: RouteMemory = {
  last_route: null,
  confirmed_host_id: null,
  confirmed_build: null,
};

export type RouteLadderOptions = {
  /** Addresses in order of priority. */
  readonly routes: readonly string[];
  readonly memory?: RouteMemory;
  readonly transport?: RouteTransport;
  readonly timings?: Partial<RouteTimings>;
  /** The most that one event of a Patch stream may hold. */
  readonly maxEventBytes?: number;
  /** Told when the memory changes, so that the owner of the ladder can keep it. */
  readonly remember?: (memory: RouteMemory) => void;
  /** Routes that failed requests a moment ago, from an earlier ladder. */
  readonly rests?: RouteRests;
  /** Told when those change. It is only worth keeping for a minute. */
  readonly rested?: (rests: RouteRests) => void;
  readonly now?: () => number;
};

/** A moment on both clocks: one of them stands still while some computers sleep, and the other can be set. */
export type Mark = { readonly at: number; readonly wall: number };

export type Rung = {
  readonly route: RemoteRoute;
  /** Whether reaching the address proves which host answered. */
  readonly proves: boolean;
  state: RouteState;
  health: Health | undefined;
  /** When the host last answered anything here. */
  answered: Mark;
  /** When it last said who it is. Nothing but a health answer sets this. */
  verified: Mark;
  /** An answer broke off, or a stream ended, since the last health answer. */
  broken: boolean;
  /** Whether it ever gave a health answer that this client understands. */
  compatible: boolean;
  asking: Promise<boolean> | undefined;
};

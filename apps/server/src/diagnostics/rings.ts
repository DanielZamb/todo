import type {
  DiagnosticObservations,
  DiagnosticsSnapshot,
} from "@todo/profiler";

/** A fixed number of slots that overwrite the oldest value when full. */
export class Ring<A> {
  private readonly slots: (A | undefined)[];
  private cursor = 0;
  private count = 0;
  constructor(readonly capacity: number) {
    this.slots = Array.from({ length: capacity }, () => undefined);
  }
  push(value: A) {
    this.slots[this.cursor] = value;
    this.cursor = (this.cursor + 1) % this.capacity;
    this.count = Math.min(this.count + 1, this.capacity);
  }
  clear() {
    this.slots.fill(undefined);
    this.cursor = 0;
    this.count = 0;
  }
  /** The values, oldest first. */
  values(): A[] {
    const values: A[] = [];
    for (let offset = 0; offset < this.count; offset++) {
      const value =
        this.slots[
          (this.cursor - this.count + offset + this.capacity) % this.capacity
        ];
      if (value !== undefined) values.push(value);
    }
    return values;
  }
}

/** One answered request, as the rings keep it. */
export interface RequestRecord {
  /** A monotonic time in milliseconds: the window is counted on this. */
  readonly time: number;
  readonly route: string;
  readonly duration: number;
  readonly status: number;
}

/** How long, in milliseconds, the latency and error rings look back. */
export const latencyWindowMs = 300_000;
export const latencyCapacity = 2048;
/** After this many distinct routes the rest are counted under `other routes`. */
export const latencyRouteLimit = 64;
export const otherRoutes = "other routes";
export const latencySampleCount = 60;
export const errorCapacity = 100;
/** A response with this status or more is an error row. */
export const errorStatus = 400;
/** A request this slow, in milliseconds, or one that failed, is important. */
export const slowRequestMs = 20;

/** The value at the nearest rank of `percent`, of values sorted ascending. */
export function nearestRank(sorted: readonly number[], percent: number) {
  return (
    sorted[Math.max(0, Math.ceil((sorted.length * percent) / 100) - 1)] ?? 0
  );
}

type Latency = DiagnosticsSnapshot["latency"];

/**
 * The last 2,048 requests, of which those in the last five minutes are read.
 * Candidate 15 `RequestRing`, `store/diagnostics.ts:62-99, 301-335`.
 */
export class LatencyRing {
  private readonly ring = new Ring<RequestRecord>(latencyCapacity);
  record(request: RequestRecord) {
    this.ring.push({
      ...request,
      duration: Math.max(0, request.duration),
    });
  }
  /**
   * Per route, how many requests and their nearest-rank 50th, 95th and 99th
   * percentile, for the routes seen in the window, the first 64 apiece and
   * the rest as `other routes`; the last 60 durations; and what the byte bound
   * needs to know about each route (was one slow or failed, and when was the
   * last).
   */
  summarize(now: number): {
    readonly latency: Latency;
    readonly observations: DiagnosticObservations;
  } {
    const since = now - latencyWindowMs;
    const requests = this.ring.values().filter(({ time }) => time > since);
    const grouped = new Map<string, number[]>();
    const priority = new Map<string, { important: boolean; order: number }>();
    for (const request of requests) {
      const route =
        grouped.has(request.route) || grouped.size < latencyRouteLimit
          ? request.route
          : otherRoutes;
      const durations = grouped.get(route) ?? [];
      durations.push(request.duration);
      grouped.set(route, durations);
      priority.set(route, {
        important:
          (priority.get(route)?.important ?? false) ||
          request.duration >= slowRequestMs ||
          request.status >= errorStatus,
        order: request.time,
      });
    }
    const routes = [...grouped]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([route, values]) => {
        const durations = values.sort((a, b) => a - b);
        return {
          route,
          count: durations.length,
          p50_ms: nearestRank(durations, 50),
          p95_ms: nearestRank(durations, 95),
          p99_ms: nearestRank(durations, 99),
        };
      });
    const newest = requests.slice(-latencySampleCount);
    return {
      latency: {
        window_seconds: 300,
        capacity: 2048,
        routes,
        samples: newest.map(({ duration }) => duration),
      },
      observations: {
        latency: newest.map(({ duration, status }) => ({ duration, status })),
        routes: priority,
      },
    };
  }
}

/** The code an error row shows for a response status. */
export function errorCode(status: number) {
  if (status === 409) return "conflict";
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  return status < 500 ? "invalid_request" : "internal_error";
}

interface ErrorRecord extends RequestRecord {
  readonly id: number;
  /** The wall-clock time in milliseconds, for the row's `time`. */
  readonly at: number;
}

/** One row of the `errors` list before its time is written as an Instant. */
export interface ErrorRow {
  readonly id: number;
  readonly at: number;
  readonly code: string;
  readonly route: string;
}

/**
 * The last 100 responses with status 400 or more, those of the last five
 * minutes read newest first. Candidate 15 `store/diagnostics.ts:106, 437-456`.
 */
export class ErrorRing {
  private readonly ring = new Ring<ErrorRecord>(errorCapacity);
  private nextId = 0;
  /** Keeps the response if its status is 400 or more; returns whether it did. */
  record(request: RequestRecord & { readonly at: number }) {
    if (request.status < errorStatus) return false;
    this.ring.push({ ...request, id: ++this.nextId });
    return true;
  }
  rows(now: number): ErrorRow[] {
    const since = now - latencyWindowMs;
    return this.ring
      .values()
      .filter(({ time }) => time > since)
      .reverse()
      .map(({ id, at, status, route }) => ({
        id,
        at,
        code: errorCode(status),
        route,
      }));
  }
}

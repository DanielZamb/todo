import type { DiagnosticsSnapshot } from "@todo/profiler";
import type { ServerFacts } from "./assemble.ts";
import { ClientRegistry } from "./clients.ts";
import { CredentialUse } from "./credential-use.ts";
import { ErrorRing, LatencyRing } from "./rings.ts";
import { type RouteTemplate, routeLabel, routesOfContract } from "./routes.ts";
import { Throughput } from "./throughput.ts";

/** The two clocks the collector reads; a test moves them by hand. */
export interface CollectorClock {
  /** Wall-clock milliseconds. */
  readonly now: () => number;
  /** A monotonic clock in milliseconds, the one the five-minute window runs on. */
  readonly monotonic: () => number;
}

const systemClock: CollectorClock = {
  now: () => Date.now(),
  monotonic: () => performance.now(),
};

/**
 * What the server keeps for Diagnostics between requests: the latency and
 * error rings, the open streams, when each credential was last used, and the
 * throughput of the Operation log. Everything here is memory, gone with the
 * process, and a restore of the database clears what described the old one.
 */
export class DiagnosticsCollector {
  readonly clients: ClientRegistry;
  readonly credentialUse = new CredentialUse();
  private readonly latency = new LatencyRing();
  private readonly errors = new ErrorRing();
  private readonly throughput = new Throughput();
  private readonly startedAt: number;
  private readonly startedMonotonic: number;
  private generation: string | null = null;

  constructor(
    private readonly clock: CollectorClock = systemClock,
    private readonly routes: readonly RouteTemplate[] = routesOfContract(),
  ) {
    this.clients = new ClientRegistry(clock.now);
    this.startedAt = clock.now();
    this.startedMonotonic = clock.monotonic();
  }

  /** A response was returned: counted under the template of the route it matched. */
  request(method: string, path: string, duration: number, status: number) {
    this.record(routeLabel(method, path, this.routes), duration, status);
  }

  /** A response was returned for a route that is not a path, such as a recorder fault. */
  record(route: string, duration: number, status: number) {
    const time = this.clock.monotonic();
    this.latency.record({ time, route, duration, status });
    this.errors.record({
      time,
      at: this.clock.now(),
      route,
      duration,
      status,
    });
  }

  /** The Store's `credentialUsed` listener. */
  readonly credentialUsed = (id: string, time: number) => {
    this.credentialUse.used(id, time);
  };

  /**
   * A restore replaced the database, so the readings and each stream's last
   * event id described the old one. The first generation seen is the baseline.
   */
  observeGeneration(generation: string) {
    if (this.generation !== null && this.generation !== generation) {
      this.throughput.clear();
      this.clients.clearCursors();
    }
    this.generation = generation;
  }

  /** The once-a-second sample: the Operation log's newest `seq` and the public generation. */
  sample(newestSeq: number, generation: string) {
    this.observeGeneration(generation);
    this.throughput.sample(newestSeq, this.clock.now());
  }

  /**
   * What the server knows for one read. `credentials` is what the store read
   * listed: a credential that is not in force is forgotten, unless the list was
   * cut short.
   */
  facts(input: {
    readonly version: string;
    readonly memoryBytes: number;
    readonly nextWakeAt: number | null;
    readonly generation: string;
    readonly credentials: {
      readonly credentials: readonly { readonly id: string }[];
      readonly total: number;
    };
    readonly profiler?: DiagnosticsSnapshot["profiler"] | undefined;
  }): ServerFacts {
    this.observeGeneration(input.generation);
    this.credentialUse.reconcile(
      input.credentials.credentials.map(({ id }) => id),
      input.credentials.total === input.credentials.credentials.length,
    );
    const monotonic = this.clock.monotonic();
    const { latency, observations } = this.latency.summarize(monotonic);
    return {
      now: this.clock.now(),
      runtime: {
        version: input.version,
        started_at: this.startedAt,
        uptime_seconds: Math.max(0, (monotonic - this.startedMonotonic) / 1000),
        memory_bytes: input.memoryBytes,
      },
      clients: this.clients.list(),
      errors: this.errors.rows(monotonic),
      latency,
      observations,
      throughput: this.throughput.values(),
      nextWakeAt: input.nextWakeAt,
      lastUsed: (id) => this.credentialUse.lastUsed(id),
      ...(input.profiler ? { profiler: input.profiler } : {}),
    };
  }
}

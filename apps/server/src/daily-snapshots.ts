import type { SpanSample } from "@todo/profiler";
import { runDailySnapshot, type Store } from "@todo/store";
import { Effect } from "effect";

/** Time as the daily job sees it, so a test moves it without waiting. */
export interface DailyClock {
  readonly now: () => number;
  readonly sleep: (ms: number) => Effect.Effect<void>;
}

export const systemClock: DailyClock = {
  now: Date.now,
  sleep: (ms) => Effect.sleep(ms),
};

const day = 86_400_000;
const retry = 60_000;
const nextMidnight = (now: number) => (Math.floor(now / day) + 1) * day;

/**
 * The server's daily Snapshot. `tick` takes today's Snapshot unless one
 * exists, prunes after a new one, records the attempt in Diagnostics as
 * completed or failed, and returns how long to wait for the next UTC day. A
 * failed attempt waits one minute and tries again.
 */
export function dailySnapshots(
  store: Store,
  observe: (sample: SpanSample) => void,
  clock: DailyClock = systemClock,
) {
  function tick() {
    const start_ms = performance.now();
    const sample = (outcome: "completed" | "failed") => {
      try {
        observe({
          stage: "job",
          start_ms,
          duration_ms: performance.now() - start_ms,
          outcome,
          metadata: { operation: "snapshots" },
        });
      } catch {
        // Diagnostics cannot change what the job did.
      }
    };
    try {
      const taken = runDailySnapshot(store, clock.now);
      if (taken) sample("completed");
      return Math.max(1, nextMidnight(clock.now()) - clock.now());
    } catch {
      sample("failed");
      return retry;
    }
  }
  /** Waits `delay`, then ticks at every UTC midnight and after each failure. */
  const follow = (delay: number) =>
    Effect.gen(function* () {
      let wait = delay;
      for (;;) {
        yield* clock.sleep(wait);
        wait = tick();
      }
    });
  return { tick, follow };
}

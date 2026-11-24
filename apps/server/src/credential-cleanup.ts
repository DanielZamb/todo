import type { SpanSample } from "@todo/profiler";
import {
  nextCredentialExpiry,
  pruneExpiredCredentials,
  type Store,
} from "@todo/store";
import { Effect } from "effect";
import { type DailyClock, systemClock } from "./daily-snapshots.ts";

// Candidate 15's scheduler woke at the next expiry and never slept longer than
// a second, so a credential issued while it slept is pruned within a second of
// expiring. A failed pass is tried again after the same second.
const second = 1_000;

/**
 * The server's credential cleanup. `tick` prunes every expired credential,
 * records the pass in Diagnostics as completed when it deleted any or failed
 * when it threw, and returns how long to wait before the next pass: until the
 * next expiry, at least a millisecond and at most a second. It shares the
 * daily Snapshot's clock seam, so a test moves time by hand.
 */
export function credentialCleanup(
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
          metadata: { operation: "credentials" },
        });
      } catch {
        // Diagnostics cannot change what the job did.
      }
    };
    try {
      if (pruneExpiredCredentials(store, clock.now) > 0) sample("completed");
      const next = nextCredentialExpiry(store);
      return Math.max(
        1,
        Math.min(second, next === null ? second : next - clock.now()),
      );
    } catch {
      sample("failed");
      return second;
    }
  }
  /** Waits `delay`, then ticks, and again after each delay it returns. */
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

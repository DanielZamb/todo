import type { SpanSample } from "@todo/profiler";
import { nextScheduledWake, runDueWork, type Store } from "@todo/store";
import { Effect } from "effect";
import { type JobClock, systemClock } from "./daily-snapshots.ts";

// Candidate 15's scheduler woke at the next scheduled or due time and never
// slept longer than a second, so a Task is reminded within a second of its due
// Instant even when it was added while the job slept. A failed pass is tried
// again after the same second.
const second = 1_000;

/**
 * The server's reminders and snooze wake-ups. `tick` runs one pass of
 * scheduled work, tells the event streams when the pass wrote anything,
 * records the pass in Diagnostics as completed when it did or failed when it
 * threw, and returns how long to wait before the next pass: until the next
 * scheduled or due Instant, at least a millisecond and at most a second. It
 * shares the other jobs' clock seam, so a test moves time by hand.
 */
export function reminders(
  store: Store,
  observe: (sample: SpanSample) => void,
  clock: JobClock = systemClock,
  wake: () => void = () => undefined,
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
          metadata: { operation: "reminders" },
        });
      } catch {
        // Diagnostics cannot change what the job did.
      }
    };
    try {
      const done = runDueWork(store, clock.now);
      if (done.woken > 0 || done.reminders > 0) {
        sample("completed");
        try {
          wake();
        } catch {
          // The streams also look again on their own fallback.
        }
      }
      const next = nextScheduledWake(store, clock.now);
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

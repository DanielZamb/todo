import type { SpanSample } from "@todo/profiler";
import { nextScheduledWake, runDueWork, type Store } from "@todo/store";
import { type JobClock, job, systemClock, waitUpTo } from "./job.ts";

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
 * shares the other jobs' clock and recording (`job`), so a test moves time by
 * hand.
 */
export function reminders(
  store: Store,
  observe: (sample: SpanSample) => void,
  clock: JobClock = systemClock,
  wake: () => void = () => undefined,
) {
  return job({
    operation: "reminders",
    observe,
    clock,
    run: () => {
      const done = runDueWork(store, clock.now);
      return done.woken > 0 || done.reminders > 0;
    },
    wrote: wake,
    wait: () => waitUpTo(nextScheduledWake(store, clock.now), clock.now()),
    retry: second,
  });
}

import type { SpanSample } from "@todo/profiler";
import { runDailySnapshot, type Store } from "@todo/store";
import { type JobClock, job, systemClock } from "./job.ts";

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
  clock: JobClock = systemClock,
) {
  return job({
    operation: "snapshots",
    observe,
    clock,
    run: () => runDailySnapshot(store, clock.now) !== null,
    wait: () => Math.max(1, nextMidnight(clock.now()) - clock.now()),
    retry,
  });
}

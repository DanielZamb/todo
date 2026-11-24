import type { SpanSample } from "@todo/profiler";
import {
  nextCredentialExpiry,
  pruneExpiredCredentials,
  type Store,
} from "@todo/store";
import { type JobClock, job, systemClock, waitUpTo } from "./job.ts";

// Candidate 15's scheduler woke at the next expiry and never slept longer than
// a second, so a credential issued while it slept is pruned within a second of
// expiring. A failed pass is tried again after the same second.
const second = 1_000;

/**
 * The server's credential cleanup. `tick` prunes every expired credential,
 * records the pass in Diagnostics as completed when it deleted any or failed
 * when it threw, and returns how long to wait before the next pass: until the
 * next expiry, at least a millisecond and at most a second. It shares the
 * other jobs' clock and recording (`job`), so a test moves time by hand.
 */
export function credentialCleanup(
  store: Store,
  observe: (sample: SpanSample) => void,
  clock: JobClock = systemClock,
) {
  return job({
    operation: "credentials",
    observe,
    clock,
    run: () => pruneExpiredCredentials(store, clock.now) > 0,
    wait: () => waitUpTo(nextCredentialExpiry(store), clock.now()),
    retry: second,
  });
}

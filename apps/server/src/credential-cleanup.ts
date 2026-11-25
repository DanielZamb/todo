import type { SpanSample } from "@todo/profiler";
import { runCredentialCleanup, type Store } from "@todo/store";
import { type JobClock, job, systemClock } from "./job.ts";

// A failed pass is tried again after a second.
const second = 1_000;

/**
 * The server's credential cleanup. `tick` prunes every expired credential and
 * observes the earliest remaining expiry in one cut, records the pass in
 * Diagnostics as completed when it deleted any or failed when it threw, and
 * returns how long to sleep before the next pass: until the next expiry (at
 * least a millisecond), or `null` to park until `wake()` is signalled when a
 * sooner-expiring credential is issued.
 */
export function credentialCleanup(
  store: Store,
  observe: (sample: SpanSample) => void,
  clock: JobClock = systemClock,
) {
  let nextExpiry: number | null = null;
  return job<number | null>({
    operation: "credentials",
    observe,
    clock,
    run: () => {
      nextExpiry = null;
      const pass = runCredentialCleanup(store, clock.now);
      nextExpiry = pass.nextExpiry;
      return pass.deleted > 0;
    },
    wait: () =>
      nextExpiry === null ? null : Math.max(1, nextExpiry - clock.now()),
    retry: second,
  });
}

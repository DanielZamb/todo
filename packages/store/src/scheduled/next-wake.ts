import type { Store } from "../sqlite/store.ts";
import { deadline } from "./deadline.ts";
import { openInstantDues, reminded, snoozedInstants } from "./due.ts";

// A poll once a second is not an observation of the store.
const quiet = () => undefined;

/**
 * When scheduled work is next due, in milliseconds, or null when none is: the
 * earliest scheduled Instant of a snoozed Task and the earliest due Instant of
 * an open Task that was not reminded of it. A time already past is returned as
 * it is (work that did not run, or is about to). A due Instant still ahead
 * cannot have been reminded of, so only a reached one is looked up. Candidate
 * 15 `scheduled-work.ts` `nextAt`.
 */
export function nextScheduledWake(
  store: Store,
  now: () => number,
): number | null {
  return readNextWake(store, now).at;
}

/** `nextScheduledWake`, with the committed cut it was read from. */
export function readNextWake(store: Store, now: () => number) {
  const time = now();
  const { value, marker } = store.readCut((reader) => {
    const times = snoozedInstants(reader).map(({ at }) => deadline(at));
    for (const task of openInstantDues(reader)) {
      const at = deadline(task.at);
      if (at > time || !reminded(reader, task)) times.push(at);
    }
    return times;
  }, quiet);
  const at = value.reduce<number | null>(
    (next, at) => (next === null ? at : Math.min(next, at)),
    null,
  );
  return { at, marker };
}

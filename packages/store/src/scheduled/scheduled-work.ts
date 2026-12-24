import type { Store } from "../sqlite/store.ts";
import { readNextWake } from "./next-wake.ts";
import { type DueWork, runDueWork } from "./run-due.ts";

// A poll once a second is not an observation of the store.
const quiet = () => undefined;
const nothing: DueWork = { woken: 0, reminders: 0 };

/**
 * `runDueWork` and `nextScheduledWake` for a caller that asks once a second.
 * Both read every Task. What they find depends on the committed rows and the
 * time alone, and every change to a Task is a row of the Operation log (a
 * restore changes the generation), so once a pass has found when work is next
 * due, a pass before then on the same cut does nothing and reads no Task.
 */
export function scheduledWork(store: Store, now: () => number) {
  let known: ReturnType<typeof readNextWake> | undefined;

  function settled() {
    if (!known || (known.at !== null && now() >= known.at)) return false;
    const { marker } = store.readCut(() => undefined, quiet);
    return (
      marker.seq === known.marker.seq &&
      marker.generation === known.marker.generation
    );
  }

  return {
    run(): DueWork {
      if (settled()) return nothing;
      known = undefined;
      return runDueWork(store, now);
    },
    /** When work is next due; read after a `run`, which forgets it if the cut moved. */
    next(): number | null {
      known ??= readNextWake(store, now);
      return known.at;
    },
  };
}

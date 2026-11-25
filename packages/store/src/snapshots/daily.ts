import { createOwnerSnapshot } from "../sqlite/owner-snapshot.ts";
import type { Store } from "../sqlite/store.ts";
import {
  existingSnapshotDirectory,
  loadManifests,
  snapshotDirectory,
} from "./files.ts";
import { pruneSnapshots } from "./prune.ts";

/**
 * The daily Snapshot: one per UTC date, none when that date already has one,
 * and none before the Owner exists, since an empty database holds nothing to
 * protect. A new one is followed by a prune under the retention policy.
 */
export function runDailySnapshot(store: Store, now: () => number) {
  // A quiet read: asking whether there is an Owner yet is not an observation.
  const initialized =
    store.readCut(
      (lease) => lease.all("SELECT 1 FROM owner LIMIT 1"),
      () => undefined,
    ).value.length === 1;
  if (!initialized) return null;
  const today = new Date(now()).toISOString().slice(0, 10);
  const directory = snapshotDirectory(store.databasePath);
  const taken =
    existingSnapshotDirectory(directory) &&
    loadManifests(directory).some(
      ({ value }) =>
        value.reason === "daily" && value.created_at.startsWith(today),
    );
  if (taken) return null;
  const snapshot = createOwnerSnapshot(store, "daily", now);
  const pruned = pruneSnapshots(store.databasePath, false, now());
  return { snapshot, pruned: pruned.removed.length };
}

import { existsSync } from "node:fs";
import { createOwnerSnapshot } from "../sqlite/owner-snapshot.ts";
import type { Store } from "../sqlite/store.ts";
import { loadManifests, snapshotDirectory } from "./files.ts";
import { pruneSnapshots } from "./prune.ts";

/**
 * The daily Snapshot: one per UTC date, none when that date already has one.
 * A new one is followed by a prune under the retention policy.
 */
export function runDailySnapshot(store: Store, now: () => number) {
  const today = new Date(now()).toISOString().slice(0, 10);
  const directory = snapshotDirectory(store.databasePath);
  const taken =
    existsSync(directory) &&
    loadManifests(directory).some(
      ({ value }) =>
        value.reason === "daily" && value.created_at.startsWith(today),
    );
  if (taken) return null;
  const snapshot = createOwnerSnapshot(store, "daily", now);
  const pruned = pruneSnapshots(store.databasePath, false, now());
  return { snapshot, pruned: pruned.removed.length };
}

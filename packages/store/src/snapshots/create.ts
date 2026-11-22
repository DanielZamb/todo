import { snapshotReasonMessage, validSnapshotReason } from "@todo/domain";
import { createOwnerSnapshot } from "../sqlite/owner-snapshot.ts";
import type { Store } from "../sqlite/store.ts";
import { ensureSnapshotDirectory, loadManifests } from "./files.ts";
import { SnapshotRefusal } from "./refusal.ts";

/** An Owner's Snapshot of the whole database as it stands now. */
export function createSnapshot(
  store: Store,
  reason: string,
  now: () => number,
) {
  if (!validSnapshotReason(reason))
    throw new SnapshotRefusal("invalid_args", snapshotReasonMessage);
  loadManifests(ensureSnapshotDirectory(store.databasePath));
  return createOwnerSnapshot(store, reason, now);
}

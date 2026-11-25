import {
  existingSnapshotDirectory,
  loadManifests,
  readManifest,
  snapshotDirectory,
} from "./files.ts";

/** Newest first. A database that never took a Snapshot has no directory. */
export function listSnapshots(databasePath: string) {
  const directory = snapshotDirectory(databasePath);
  if (!existingSnapshotDirectory(directory))
    return { snapshots: [], last_snapshot_at: null } as const;
  const snapshots = loadManifests(directory).map(({ value }) => value);
  return {
    snapshots,
    last_snapshot_at: snapshots[0]?.created_at ?? null,
  };
}

export function showSnapshot(databasePath: string, id: string) {
  return readManifest(snapshotDirectory(databasePath), id).value;
}

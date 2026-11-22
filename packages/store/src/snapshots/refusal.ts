export type SnapshotRefusalCode =
  | "not_found"
  | "invalid_snapshot"
  | "newer_schema"
  | "invalid_args";

/**
 * A Snapshot request the Owner can correct: an unknown id, a bad file or a
 * newer schema. Anything else that fails is a storage fault.
 */
export class SnapshotRefusal extends Error {
  constructor(
    readonly code: SnapshotRefusalCode,
    message: string,
  ) {
    super(message);
  }
}

/**
 * A Purge met a stored Snapshot that fails its checksum or identity (a missing
 * file, a size or a checksum that the manifest does not name). It stops before
 * anything commits. The id is its own field so a caller never parses the text.
 */
export class PurgeStoppedBySnapshot extends SnapshotRefusal {
  declare readonly code: "invalid_snapshot";
  constructor(readonly snapshotId: string) {
    super(
      "invalid_snapshot",
      `Snapshot ${snapshotId} checksum mismatch; Purge stopped`,
    );
  }
}

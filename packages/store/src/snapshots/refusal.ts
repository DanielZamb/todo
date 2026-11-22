export type SnapshotRefusalCode =
  | "not_found"
  | "invalid_snapshot"
  | "newer_schema"
  | "invalid_args";

/**
 * The one text for "the folder that holds the Snapshots is not a private
 * directory", as candidate 15 words it. Every check of that folder uses it.
 */
export const snapshotDirectoryMessage =
  "Snapshot directory must be a private directory";

/**
 * A Snapshot request the Owner can correct: an unknown id, a bad file or a
 * newer schema. Anything else that fails is a storage fault. `snapshotId` is
 * the stored Snapshot the refusal is about, when it names one; a refusal about
 * the folder, or about no Snapshot in particular, carries none.
 */
export class SnapshotRefusal extends Error {
  constructor(
    readonly code: SnapshotRefusalCode,
    message: string,
    readonly snapshotId?: string,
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
  declare readonly snapshotId: string;
  constructor(snapshotId: string) {
    super(
      "invalid_snapshot",
      `Snapshot ${snapshotId} checksum mismatch; Purge stopped`,
      snapshotId,
    );
  }
}

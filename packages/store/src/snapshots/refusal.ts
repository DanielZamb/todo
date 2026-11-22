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

export const snapshotReasonMessage =
  "Snapshot reason must contain 1 to 500 characters";

/** A Snapshot reason is 1 to 500 characters and not only whitespace. */
export const validSnapshotReason = (reason: string) =>
  reason.trim().length > 0 && reason.length <= 500;

import { Schema } from "effect";
import { Instant } from "../entities/time.ts";

export const SnapshotId = Schema.String.check(
  Schema.isPattern(/^[a-f0-9-]{36}$/),
);
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const SnapshotTaskCount = Schema.Struct({
  profile: Schema.String,
  name: Schema.String,
  count: Count,
});

/** One Owner Snapshot: a point-in-time copy of the whole database. */
export const SnapshotManifest = Schema.Struct({
  id: SnapshotId,
  created_at: Instant,
  schema_version: Count,
  seq: Count,
  size: Count,
  reason: Schema.NonEmptyString,
  sha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  path: Schema.String,
  task_counts: Schema.Array(SnapshotTaskCount),
}).annotate({ identifier: "SnapshotManifest" });
export type SnapshotManifest = typeof SnapshotManifest.Type;

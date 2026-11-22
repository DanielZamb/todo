import {
  Instant,
  inputLimits,
  SnapshotId,
  SnapshotManifest,
} from "@todo/domain";
import { Schema } from "effect";
import { operationPositionField } from "../history/position.ts";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const CreateSnapshot = Schema.Struct({
  reason: Schema.NonEmptyString.check(Schema.isMaxLength(inputLimits.reason)),
}).annotate({ identifier: "CreateSnapshot" });

/** Restore and prune both preview with `dry_run: true`. */
export const SnapshotDryRun = Schema.Struct({
  dry_run: Schema.Boolean,
}).annotate({ identifier: "SnapshotDryRun" });

export const SnapshotList = Schema.Struct({
  snapshots: Schema.Array(SnapshotManifest),
  last_snapshot_at: Schema.NullOr(Instant),
}).annotate({ identifier: "SnapshotList" });

export const SnapshotPruneReport = Schema.Struct({
  dry_run: Schema.Boolean,
  removed: Schema.Array(SnapshotManifest),
  retained: Count,
}).annotate({ identifier: "SnapshotPruneReport" });

export const SnapshotRestoreReport = Schema.Struct({
  ...operationPositionField,
  id: SnapshotId,
  dry_run: Schema.Boolean,
  seq_before: Count,
  seq_after: Count,
  seq_delta: Schema.Int,
  task_counts: Schema.Array(
    Schema.Struct({
      profile: Schema.String,
      name: Schema.String,
      before: Count,
      after: Count,
    }),
  ),
  safety_snapshot: Schema.NullOr(SnapshotManifest),
  generation: Schema.String,
}).annotate({ identifier: "SnapshotRestoreReport" });

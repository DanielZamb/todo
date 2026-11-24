import {
  SnapshotList,
  SnapshotPruneReport,
  SnapshotRestoreReport,
} from "@todo/contract";
import { Schema } from "effect";
import { freezeShape } from "./freeze-shape.ts";
import { OperationPosition15 } from "./output-shapes.ts";

const SnapshotManifest = SnapshotList.fields.snapshots.value;
export const SnapshotId = SnapshotManifest.fields.id;

const snapshotKeys: readonly (readonly string[])[] = [
  ["generation", "seq"],
  ["profile", "name", "count"],
  [
    "id",
    "created_at",
    "schema_version",
    "seq",
    "size",
    "reason",
    "sha256",
    "path",
    "task_counts",
  ],
  ["snapshots", "last_snapshot_at"],
  ["profile", "name", "before", "after"],
  [
    "operation_position",
    "id",
    "dry_run",
    "seq_before",
    "seq_after",
    "seq_delta",
    "task_counts",
    "safety_snapshot",
    "generation",
  ],
  ["dry_run", "removed", "retained"],
];

export const snapshotShape = <S extends Schema.Constraint>(base: S): S =>
  freezeShape(base, snapshotKeys);

export const SnapshotManifest15 = snapshotShape(SnapshotManifest);
export const SnapshotList15 = snapshotShape(SnapshotList);
export const SnapshotRestoreReport15 = snapshotShape(SnapshotRestoreReport);
export const SnapshotPruneReport15 = snapshotShape(SnapshotPruneReport);

/** What `todo snapshot create` and `todo snapshot show` print as JSON. */
export const SnapshotResponse = Schema.Struct({
  generated_at: Schema.String,
  snapshot: SnapshotManifest15,
});

/** What `todo snapshot list` prints as JSON. */
export const SnapshotListResponse = Schema.Struct({
  generated_at: Schema.String,
  ...SnapshotList15.fields,
});

/** What `todo snapshot restore` prints as JSON. */
export const SnapshotRestoreResponse = Schema.Struct({
  generated_at: Schema.String,
  restore: SnapshotRestoreReport15,
  operation_position: Schema.optionalKey(OperationPosition15),
});

/** What `todo snapshot prune` prints as JSON. */
export const SnapshotPruneResponse = Schema.Struct({
  generated_at: Schema.String,
  prune: SnapshotPruneReport15,
});

export const snapshotGuides = {
  snapshot: {
    purpose:
      "Create, list, show, restore and prune Snapshots, which are point-in-time copies of the whole Todo database.",
    synopsis: "todo snapshot <create|list|show|restore|prune>",
    flags: [],
    output:
      "json returns generated_at with the subcommand's report. md prints the same report.",
    examples: ["todo snapshot list", "todo snapshot create --reason manual"],
  },
  "snapshot create": {
    purpose: "Create a Snapshot of the whole Todo database now.",
    synopsis: "todo snapshot create [--reason <text>]",
    flags: ["--reason <text> (default manual)"],
    output: "json returns generated_at and snapshot with its manifest.",
    examples: ["todo snapshot create --reason before-cleanup"],
  },
  "snapshot list": {
    purpose: "List stored Snapshots, newest first.",
    synopsis: "todo snapshot list",
    flags: [],
    output: "json returns generated_at and the stored Snapshot manifests.",
    examples: ["todo snapshot list --format json"],
  },
  "snapshot show": {
    purpose: "Show one Snapshot's manifest.",
    synopsis: "todo snapshot show <snapshot-id>",
    flags: [],
    output: "json returns generated_at and snapshot. Unknown ids exit 3.",
    examples: ["todo snapshot show <snapshot-id>"],
  },
  "snapshot restore": {
    purpose:
      "Restore the whole database from a Snapshot after taking a Snapshot of the current state.",
    synopsis: "todo snapshot restore <snapshot-id> [--dry-run]",
    flags: [
      "--dry-run (default false, report Task counts per Profile without writing)",
    ],
    output: "json returns generated_at and restore with the change report.",
    examples: [
      "todo snapshot restore <snapshot-id> --dry-run",
      "todo snapshot restore <snapshot-id>",
    ],
  },
  "snapshot prune": {
    purpose: "Delete Snapshots outside the retention policy.",
    synopsis: "todo snapshot prune [--dry-run]",
    flags: ["--dry-run (default false, list what would be deleted)"],
    output: "json returns generated_at and prune with kept and removed ids.",
    examples: ["todo snapshot prune --dry-run"],
  },
} as const;

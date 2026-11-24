import {
  SnapshotList,
  SnapshotPruneReport,
  SnapshotRestoreReport,
  Task,
} from "@todo/contract";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  SnapshotId,
  SnapshotListResponse,
  SnapshotPruneResponse,
  SnapshotResponse,
  SnapshotRestoreResponse,
  snapshotShape,
} from "../src/snapshot-shape.ts";

const Instant = Task.fields.created_at;
const snapId = SnapshotId.make("11111111-1111-1111-1111-111111111111");
const safetyId = SnapshotId.make("22222222-2222-2222-2222-222222222222");
const ts = Instant.make("2026-11-24T00:00:00.000Z");

const sampleManifest = (id = snapId) => ({
  task_counts: [{ count: 3, name: "Default", profile: "default" }],
  path: "/tmp/snapshots/snap.sqlite",
  sha256: "a".repeat(64),
  reason: "manual",
  size: 4096,
  seq: 5,
  schema_version: 12,
  created_at: ts,
  id,
});

describe("snapshot response projections", () => {
  it("preserves exact candidate 15 field order on create/show, list, restore, and prune", () => {
    const manifestRes = Schema.encodeUnknownSync(SnapshotResponse)({
      generated_at: ts,
      snapshot: sampleManifest(),
    });
    expect(Object.keys(manifestRes)).toEqual(["generated_at", "snapshot"]);
    expect(Object.keys(manifestRes.snapshot)).toEqual([
      "id",
      "created_at",
      "schema_version",
      "seq",
      "size",
      "reason",
      "sha256",
      "path",
      "task_counts",
    ]);
    expect(Object.keys(manifestRes.snapshot.task_counts[0] as object)).toEqual([
      "profile",
      "name",
      "count",
    ]);

    const listRes = Schema.encodeUnknownSync(SnapshotListResponse)({
      generated_at: ts,
      last_snapshot_at: ts,
      snapshots: [sampleManifest()],
    });
    expect(Object.keys(listRes)).toEqual([
      "generated_at",
      "snapshots",
      "last_snapshot_at",
    ]);

    const appliedRestore = Schema.encodeUnknownSync(SnapshotRestoreResponse)({
      generated_at: ts,
      operation_position: { seq: 7, generation: "gen-2" },
      restore: {
        generation: "gen-2",
        safety_snapshot: sampleManifest(safetyId),
        task_counts: [
          { after: 3, before: 4, name: "Default", profile: "default" },
        ],
        seq_delta: -2,
        seq_after: 5,
        seq_before: 7,
        dry_run: false,
        id: snapId,
      },
    });
    expect(Object.keys(appliedRestore)).toEqual([
      "generated_at",
      "restore",
      "operation_position",
    ]);
    expect(Object.keys(appliedRestore.operation_position ?? {})).toEqual([
      "generation",
      "seq",
    ]);
    expect(Object.keys(appliedRestore.restore)).toEqual([
      "id",
      "dry_run",
      "seq_before",
      "seq_after",
      "seq_delta",
      "task_counts",
      "safety_snapshot",
      "generation",
    ]);
    expect(
      Object.keys(appliedRestore.restore.task_counts[0] as object),
    ).toEqual(["profile", "name", "before", "after"]);
    expect(Object.keys(appliedRestore.restore.safety_snapshot ?? {})).toEqual([
      "id",
      "created_at",
      "schema_version",
      "seq",
      "size",
      "reason",
      "sha256",
      "path",
      "task_counts",
    ]);

    const dryRunRestore = Schema.encodeUnknownSync(SnapshotRestoreResponse)({
      generated_at: ts,
      restore: {
        id: snapId,
        dry_run: true,
        seq_before: 7,
        seq_after: 5,
        seq_delta: -2,
        task_counts: [],
        safety_snapshot: null,
        generation: "gen-1",
      },
    });
    expect(Object.keys(dryRunRestore)).toEqual(["generated_at", "restore"]);

    const pruneRes = Schema.encodeUnknownSync(SnapshotPruneResponse)({
      generated_at: ts,
      prune: {
        retained: 2,
        removed: [sampleManifest()],
        dry_run: true,
      },
    });
    expect(Object.keys(pruneRes)).toEqual(["generated_at", "prune"]);
    expect(Object.keys(pruneRes.prune)).toEqual([
      "dry_run",
      "removed",
      "retained",
    ]);
  });

  it("drops extra contract fields from SnapshotList, SnapshotManifest, SnapshotRestoreReport, and SnapshotPruneReport", () => {
    const manifestSchema = SnapshotList.fields.snapshots.value;
    const extendedList = snapshotShape(
      Schema.Struct({
        ...SnapshotList.fields,
        extra_list: Schema.String,
        snapshots: Schema.Array(
          Schema.Struct({
            ...manifestSchema.fields,
            extra_manifest: Schema.String,
            task_counts: Schema.Array(
              Schema.Struct({
                ...manifestSchema.fields.task_counts.value.fields,
                extra_count: Schema.String,
              }),
            ),
          }),
        ),
      }),
    );
    const cutList = Schema.encodeUnknownSync(extendedList)({
      last_snapshot_at: ts,
      extra_list: "drop-me",
      snapshots: [
        {
          ...sampleManifest(),
          extra_manifest: "drop-me",
          task_counts: [
            {
              profile: "default",
              name: "Default",
              count: 1,
              extra_count: "drop-me",
            },
          ],
        },
      ],
    } as never) as Record<string, unknown>;
    expect("extra_list" in cutList).toBe(false);
    const cutManifest =
      (cutList.snapshots as Record<string, unknown>[])[0] ?? {};
    expect("extra_manifest" in cutManifest).toBe(false);
    expect(
      "extra_count" in
        ((cutManifest.task_counts as Record<string, unknown>[])[0] ?? {}),
    ).toBe(false);

    const extendedRestore = snapshotShape(
      Schema.Struct({
        ...SnapshotRestoreReport.fields,
        extra_restore: Schema.String,
        task_counts: Schema.Array(
          Schema.Struct({
            ...SnapshotRestoreReport.fields.task_counts.value.fields,
            extra_delta: Schema.String,
          }),
        ),
      }),
    );
    const cutRestore = Schema.encodeUnknownSync(extendedRestore)({
      id: snapId,
      dry_run: true,
      seq_before: 1,
      seq_after: 1,
      seq_delta: 0,
      task_counts: [
        {
          profile: "default",
          name: "Default",
          before: 1,
          after: 1,
          extra_delta: "drop-me",
        },
      ],
      safety_snapshot: null,
      generation: "gen-1",
      extra_restore: "drop-me",
    } as never) as Record<string, unknown>;
    expect("extra_restore" in cutRestore).toBe(false);
    expect(
      "extra_delta" in
        ((cutRestore.task_counts as Record<string, unknown>[])[0] ?? {}),
    ).toBe(false);

    const extendedPrune = snapshotShape(
      Schema.Struct({
        ...SnapshotPruneReport.fields,
        extra_prune: Schema.String,
      }),
    );
    const cutPrune = Schema.encodeUnknownSync(extendedPrune)({
      dry_run: false,
      removed: [],
      retained: 1,
      extra_prune: "drop-me",
    } as never) as Record<string, unknown>;
    expect("extra_prune" in cutPrune).toBe(false);
  });
});

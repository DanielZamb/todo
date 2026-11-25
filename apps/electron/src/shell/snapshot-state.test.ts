import { expect, it } from "@effect/vitest";
import type {
  SnapshotManifest,
  SnapshotPruneReport,
  SnapshotRestoreReport,
} from "../session/session-snapshots.ts";
import {
  DEFAULT_SNAPSHOT_REASON,
  formatByteSize,
  formatPruneSummary,
  formatRestoreImpact,
  formatSnapshotTimestamp,
  MAX_SNAPSHOT_REASON,
  normalizeSnapshotReason,
  snapshotErrorMessage,
  snapshotReasonKind,
  sortSnapshotsNewestFirst,
  totalSnapshotTasks,
} from "./snapshot-state.ts";

const makeManifest = (
  id: string,
  createdAt: string,
  reason: string,
): SnapshotManifest =>
  ({
    id,
    created_at: createdAt,
    schema_version: 2,
    seq: 42,
    size: 4_096,
    reason,
    sha256: "a".repeat(64),
    path: `/tmp/${id}.db`,
    task_counts: [
      { profile: "work", name: "Work", count: 3 },
      { profile: "home", name: "Home", count: 2 },
    ],
  }) as unknown as SnapshotManifest;

it("normalizes and limits Snapshot reasons and classifies retention kinds", () => {
  expect(normalizeSnapshotReason("")).toEqual({
    ok: true,
    reason: DEFAULT_SNAPSHOT_REASON,
  });
  expect(normalizeSnapshotReason("   \t ")).toEqual({
    ok: true,
    reason: "manual",
  });
  expect(normalizeSnapshotReason("  before upgrade  ")).toEqual({
    ok: true,
    reason: "before upgrade",
  });
  expect(normalizeSnapshotReason("x".repeat(MAX_SNAPSHOT_REASON))).toEqual({
    ok: true,
    reason: "x".repeat(MAX_SNAPSHOT_REASON),
  });
  expect(
    normalizeSnapshotReason("x".repeat(MAX_SNAPSHOT_REASON + 1)),
  ).toMatchObject({ ok: false });

  expect(snapshotReasonKind("pre-restore")).toBe("pre-change");
  expect(snapshotReasonKind("before Profile delete work")).toBe("pre-change");
  expect(snapshotReasonKind("before import ops.json")).toBe("pre-change");
  expect(snapshotReasonKind("daily")).toBe("daily");
  expect(snapshotReasonKind("manual")).toBe("manual");
});

it("formats byte sizes, timestamps, counts, and newest-first sort", () => {
  expect(formatByteSize(-5)).toBe("0 B");
  expect(formatByteSize(512)).toBe("512 B");
  expect(formatByteSize(2_048)).toBe("2.0 KB");
  expect(formatByteSize(3 * 1024 * 1024)).toBe("3.0 MB");

  const sampleIso = "2030-05-01T12:34:56.000Z";
  const expectedTimestamp = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(Date.parse(sampleIso)));
  expect(formatSnapshotTimestamp(sampleIso)).toBe(expectedTimestamp);
  expect(formatSnapshotTimestamp(sampleIso)).not.toMatch(/UTC|T\d\d:/u);
  expect(formatSnapshotTimestamp("not-a-date")).toBe("not-a-date");

  const s1 = makeManifest(
    "11111111-1111-4111-8111-111111111111",
    "2030-01-01T00:00:00.000Z",
    "daily",
  );
  const s2 = makeManifest(
    "22222222-2222-4222-8222-222222222222",
    "2030-01-02T00:00:00.000Z",
    "manual",
  );
  expect(totalSnapshotTasks(s1.task_counts)).toBe(5);
  expect(sortSnapshotsNewestFirst([s1, s2]).map((s) => s.id)).toEqual([
    s2.id,
    s1.id,
  ]);
});

it("formats dry-run vs applied Restore and Prune summaries and error messages", () => {
  const safety = makeManifest(
    "33333333-3333-4333-8333-333333333333",
    "2030-01-03T00:00:00.000Z",
    "pre-restore",
  );
  const dryRestore = {
    id: safety.id,
    dry_run: true,
    seq_before: 100,
    seq_after: 80,
    seq_delta: -20,
    task_counts: [{ profile: "work", name: "Work", before: 12, after: 9 }],
    safety_snapshot: null,
    generation: "gen-1",
  } as unknown as SnapshotRestoreReport;
  expect(formatRestoreImpact(dryRestore)).toContain("100 -> 80 (-20)");
  expect(formatRestoreImpact(dryRestore)).toContain("12 -> 9 Tasks");
  expect(formatRestoreImpact(dryRestore)).toContain("pre-restore");

  const appliedRestore = {
    ...dryRestore,
    dry_run: false,
    safety_snapshot: safety,
    generation: "gen-2",
  } as unknown as SnapshotRestoreReport;
  expect(formatRestoreImpact(appliedRestore)).toContain("gen-2");
  expect(formatRestoreImpact(appliedRestore)).toContain(safety.id);

  expect(
    formatPruneSummary({
      dry_run: true,
      removed: [],
      retained: 3,
    } as unknown as SnapshotPruneReport),
  ).toBe("No Snapshots to prune (3 retained).");
  expect(
    formatPruneSummary({
      dry_run: true,
      removed: [safety],
      retained: 3,
    } as unknown as SnapshotPruneReport),
  ).toBe("Preview: would remove 1 Snapshot and retain 3.");
  expect(
    formatPruneSummary({
      dry_run: false,
      removed: [safety, safety],
      retained: 3,
    } as unknown as SnapshotPruneReport),
  ).toBe("Pruned 2 Snapshots; 3 retained.");

  expect(
    snapshotErrorMessage({ kind: "forbidden", message: "Access token denied" }),
  ).toContain("Owner's passphrase session");
  expect(
    snapshotErrorMessage({ kind: "not_found", message: "No such snapshot" }),
  ).toBe("No such snapshot");
  expect(snapshotErrorMessage({ kind: "stale_scope" })).toContain(
    "active session changed",
  );
});

import { expect, it } from "@effect/vitest";
import {
  defaultRetention,
  Instant,
  isPreChangeSnapshot,
  planPrune,
  type SnapshotManifest,
  snapshotReasonMessage,
  validSnapshotReason,
} from "@todo/domain";
import { Schema } from "effect";

const now = Date.parse("2026-11-21T12:00:00.000Z");
const rows = [
  ["a", "2026-11-21T10:00:00.000Z", "manual"],
  ["b", "2026-11-21T09:00:00.000Z", "daily"],
  ["c", "2026-11-20T12:00:00.000Z", "daily"],
  ["d", "2026-11-19T12:00:00.000Z", "daily"],
  ["e", "2026-11-18T12:00:00.000Z", "daily"],
  ["f", "2026-11-17T12:00:00.000Z", "daily"],
  ["g", "2026-11-16T12:00:00.000Z", "daily"],
  ["h", "2026-11-15T12:00:00.000Z", "daily"],
  ["i", "2026-11-14T12:00:00.000Z", "daily"],
  ["j", "2026-11-13T12:00:00.000Z", "daily"],
  ["k", "2026-11-05T12:00:00.000Z", "daily"],
  ["l", "2026-10-30T12:00:00.000Z", "manual"],
  ["m", "2026-10-25T12:00:00.000Z", "daily"],
  ["n", "2026-10-01T12:00:00.000Z", "daily"],
  ["o", "2026-11-12T08:00:00.000Z", "pre-restore"],
  ["p", "2026-10-30T08:00:00.000Z", "before import m.json"],
  ["q", "2026-10-15T08:00:00.000Z", "before Profile delete work"],
  ["r", "2026-10-28T08:00:00.000Z", "pre-purge"],
] as const;
const manifests: readonly SnapshotManifest[] = rows.map(
  ([id, created_at, reason]) => ({
    id: id.repeat(36),
    created_at: Schema.decodeUnknownSync(Instant)(created_at),
    schema_version: 9,
    seq: 1,
    size: 1,
    reason,
    sha256: "0".repeat(64),
    path: `/snapshots/${id}.sqlite`,
    task_counts: [],
  }),
);
const letters = (removed: readonly SnapshotManifest[]) =>
  removed.map(({ id }) => id[0]);

// Expected values come from candidate 15's own rule, copied verbatim into
// .scratch/m6-4/prune-reference.mjs and run on these rows.
it("removes what the default policy no longer keeps, newest first", () => {
  expect(letters(planPrune(manifests, defaultRetention, now))).toEqual([
    "b",
    "i",
    "j",
    "m",
    "q",
    "n",
  ]);
});

it("keeps one Snapshot per day and per week, and a pre-change Snapshot for its window", () => {
  expect(
    letters(
      planPrune(manifests, { daily: 1, weekly: 1, pre_change_days: 0 }, now),
    ),
  ).toEqual([
    "b",
    "c",
    "d",
    "e",
    "f",
    "g",
    "h",
    "i",
    "j",
    "o",
    "k",
    "l",
    "p",
    "r",
    "m",
    "q",
    "n",
  ]);
  expect(
    letters(
      planPrune(
        manifests,
        { daily: 100, weekly: 100, pre_change_days: 10_000 },
        now,
      ),
    ),
  ).toEqual(["b"]);
});

it("always keeps the newest Snapshot, even under a zero policy", () => {
  const removed = planPrune(
    manifests,
    { daily: 0, weekly: 0, pre_change_days: 0 },
    now,
  );
  expect(removed).toHaveLength(17);
  expect(letters(removed)).not.toContain("a");
});

it("removes nothing from an empty list", () => {
  expect(planPrune([], defaultRetention, now)).toEqual([]);
});

it("takes a Snapshot before a change from its reason", () => {
  expect(
    [
      "pre-restore",
      "pre-purge",
      "pre-migration",
      "before Profile delete work",
      "before import request",
      "daily",
      "before import",
      "prepare",
    ].map(isPreChangeSnapshot),
  ).toEqual([true, true, true, true, true, false, false, false]);
});

it("accepts 1 to 500 characters that are not only whitespace", () => {
  expect(snapshotReasonMessage).toBe(
    "Snapshot reason must contain 1 to 500 characters",
  );
  expect(
    ["x", "r".repeat(500), " x ", "mé中"].map(validSnapshotReason),
  ).toEqual([true, true, true, true]);
  expect(["", "   ", "\n\t", "r".repeat(501)].map(validSnapshotReason)).toEqual(
    [false, false, false, false],
  );
});

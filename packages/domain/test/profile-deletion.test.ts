import { expect, it } from "@effect/vitest";
import {
  decideProfileDeletion,
  Instant,
  isPreChangeSnapshot,
  type ProfileDeletionFacts,
  planPrune,
  profileDeletionSnapshotReason,
  type SnapshotManifest,
  validSnapshotReason,
} from "@todo/domain";
import { Schema } from "effect";

const facts = (overrides: Partial<ProfileDeletionFacts>) =>
  decideProfileDeletion({
    live: true,
    liveProfiles: 3,
    visibleTasks: 0,
    withTasks: false,
    ...overrides,
  });

it("does not find a Profile that is absent or already deleted, whatever else is true", () => {
  expect(
    facts({ live: false, liveProfiles: 1, visibleTasks: 7, withTasks: false }),
  ).toEqual({
    kind: "refused",
    code: "not_found",
    message: "Profile not found; run todo profile list",
    visible_task_count: 0,
  });
});

it("never deletes the last live Profile, with or without Tasks, and reports its visible Tasks", () => {
  const refused = {
    kind: "refused",
    code: "last_profile",
    message:
      "The last remaining Profile cannot be deleted; create another Profile first",
  } as const;
  expect(facts({ liveProfiles: 1 })).toEqual({
    ...refused,
    visible_task_count: 0,
  });
  expect(facts({ liveProfiles: 1, visibleTasks: 4, withTasks: true })).toEqual({
    ...refused,
    visible_task_count: 4,
  });
  expect(facts({ liveProfiles: 1, visibleTasks: 4, withTasks: false })).toEqual(
    { ...refused, visible_task_count: 4 },
  );
});

it("asks for Delete Tasks too when visible Tasks remain, singular and plural", () => {
  expect(facts({ visibleTasks: 1 })).toEqual({
    kind: "refused",
    code: "profile_not_empty",
    message:
      "Profile has 1 visible Task; use --with-tasks to delete it recoverably first",
    visible_task_count: 1,
  });
  expect(facts({ visibleTasks: 2 })).toEqual({
    kind: "refused",
    code: "profile_not_empty",
    message:
      "Profile has 2 visible Tasks; use --with-tasks to delete them recoverably first",
    visible_task_count: 2,
  });
});

it("deletes a live Profile that is empty, or whose Tasks were explicitly selected", () => {
  expect(facts({})).toEqual({ kind: "delete" });
  expect(facts({ visibleTasks: 9, withTasks: true })).toEqual({
    kind: "delete",
  });
  expect(facts({ liveProfiles: 2, visibleTasks: 3, withTasks: true })).toEqual({
    kind: "delete",
  });
});

it("names its Snapshot after the Profile, and prune keeps it for thirty days", () => {
  const reason = profileDeletionSnapshotReason("Work");
  expect(reason).toBe("before Profile delete Work");
  expect(validSnapshotReason(reason)).toBe(true);
  expect(isPreChangeSnapshot(reason)).toBe(true);
  const now = Date.parse("2026-11-21T12:00:00.000Z");
  const row = (id: string, created_at: string, reason: string) =>
    ({
      id: id.repeat(36),
      created_at: Schema.decodeUnknownSync(Instant)(created_at),
      schema_version: 9,
      seq: 1,
      size: 1,
      reason,
      sha256: "0".repeat(64),
      path: `/snapshots/${id}.sqlite`,
      task_counts: [],
    }) satisfies SnapshotManifest;
  const removed = planPrune(
    [
      row("a", "2026-11-21T10:00:00.000Z", "manual"),
      row("b", "2026-10-23T12:00:00.000Z", reason),
      row("c", "2026-10-21T12:00:00.000Z", reason),
    ],
    { daily: 0, weekly: 0, pre_change_days: 30 },
    now,
  );
  // 29 days old stays, 31 days old goes.
  expect(removed.map(({ id }) => id[0])).toEqual(["c"]);
});

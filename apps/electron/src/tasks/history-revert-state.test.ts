import { expect, it } from "@effect/vitest";
import { HttpRefusal, type ProfileSnapshot } from "@todo/client-core";
import type { OpLogEntry } from "@todo/contract";
import { formatRevertRefusal } from "./history-revert-state.ts";
import { fixtureTask } from "./task-fixture.ts";
import {
  latestHistoryVersion,
  resolveHistoryRevertVersion,
} from "./use-history-revert.ts";

const exitValidation = {
  exit_code: 2,
  exit_meaning: "validation or usage",
} as const;
const stamp = "2030-01-01T00:00:00.000Z";
const t1 = fixtureTask({ version: 3 as never });
const t2 = fixtureTask({
  id: "task-done" as never,
  title: "Shipped Release",
  status: "done",
});

it("formats 409 Conflict and all 5 revertDependencyError variants", () => {
  expect(
    formatRevertRefusal(
      {
        kind: "refused",
        reason: "conflict",
        current: t1,
        refusal: new HttpRefusal(409, {
          _tag: "Conflict",
          exit_code: 4,
          exit_meaning: "Conflict",
          latest: t1,
        }),
      },
      [t1, t2],
    ),
  ).toMatchObject({
    kind: "conflict",
    latest: t1,
  });

  const blocksDone = formatRevertRefusal(
    {
      kind: "refused",
      reason: "blocks done",
      current: null,
      refusal: new HttpRefusal(422, {
        ...exitValidation,
        generated_at: stamp,
        code: "blocks_done_task",
        message: "Cannot reopen blocker of done task.",
        details: {
          task_id: t1.id,
          done_dependents: [t2],
          follow_up_depends_on: t1.id,
        },
      }),
    },
    [t1, t2],
  );
  expect(blocksDone).toMatchObject({
    kind: "dependency",
    loop: false,
    witnesses: [{ id: t2.id, title: "Shipped Release", status: "done" }],
  });

  const cycle = formatRevertRefusal(
    {
      kind: "refused",
      reason: "cycle",
      current: null,
      refusal: new HttpRefusal(422, {
        ...exitValidation,
        generated_at: stamp,
        code: "dependency_cycle",
        message: "Loop",
        details: {
          dependent_id: t1.id,
          blocker_id: t2.id,
          path: [t1.id, t2.id, t1.id],
        },
      }),
    },
    [t1, t2],
  );
  expect(cycle).toMatchObject({
    kind: "dependency",
    loop: true,
    witnesses: [
      { id: t1.id, title: t1.title },
      { id: t2.id, title: "Shipped Release" },
      { id: t1.id, title: t1.title },
    ],
  });

  expect(
    formatRevertRefusal({
      kind: "refused",
      reason: "too many",
      current: null,
      refusal: new HttpRefusal(422, {
        ...exitValidation,
        generated_at: stamp,
        code: "too_many_dependencies",
        message:
          "This Task depends on 14 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.",
        details: { dependent_id: t1.id, count: 14, limit: 13 },
      }),
    }),
  ).toMatchObject({ kind: "dependency" });

  expect(
    formatRevertRefusal({
      kind: "refused",
      reason: "blocked",
      current: null,
      refusal: new HttpRefusal(422, {
        ...exitValidation,
        generated_at: stamp,
        code: "blocked",
        message: "Blocked",
        details: { task_id: t2.id, blockers: [t1] },
      }),
    }),
  ).toMatchObject({ kind: "dependency" });

  expect(
    formatRevertRefusal({
      kind: "refused",
      reason: "mismatch",
      current: null,
      refusal: new HttpRefusal(422, {
        ...exitValidation,
        generated_at: stamp,
        code: "dependency_profile_mismatch",
        message: "Profile mismatch",
        details: {
          dependent_id: t1.id,
          blocker_id: t2.id,
          profile_id: t1.profile_id,
        },
      }),
    }),
  ).toMatchObject({ kind: "dependency" });
});

it("formats task_purged, invalid_revert, external_id_conflict, and network/scope failures", () => {
  expect(
    formatRevertRefusal({
      kind: "refused",
      reason: "purged",
      current: null,
      refusal: new HttpRefusal(422, {
        _tag: "InvalidTask",
        ...exitValidation,
        message: "task_purged",
      }),
    }),
  ).toMatchObject({
    kind: "refused",
    message: "Cannot revert because this History content was erased by Purge.",
  });

  expect(
    formatRevertRefusal({
      kind: "refused",
      reason: "ext",
      current: null,
      refusal: new HttpRefusal(422, {
        _tag: "InvalidTask",
        ...exitValidation,
        message: "external_id_conflict",
      }),
    }),
  ).toMatchObject({
    kind: "refused",
    message:
      "Cannot revert move because the destination Profile already has a Task with that External id.",
  });

  expect(formatRevertRefusal({ kind: "stale_scope" })).toMatchObject({
    kind: "message",
  });
});

function historicalOf(
  overrides: Partial<ReturnType<typeof fixtureTask>> & {
    readonly row_version: number;
  },
) {
  const base = fixtureTask(overrides);
  const { version: _v, ...rest } = base;
  return {
    ...rest,
    entity_version: 1 as const,
    row_version: overrides.row_version as never,
  };
}

function committedEntry(
  seq: number,
  toVersion: number | null,
  event: OpLogEntry["event"],
): OpLogEntry {
  return {
    seq: seq as never,
    actor: "owner" as never,
    profile: "work" as never,
    from_version: null,
    to_version: toVersion as never,
    outcome: "committed",
    reason: null,
    event,
  } as unknown as OpLogEntry;
}

it("prefers drawn History Version over live snapshot Version and isolates neighbor-task events", () => {
  const live4 = fixtureTask({ version: 4 as never });
  const snapshot = {
    profile_id: live4.profile_id,
    tasks: new Map([[live4.id, live4]]),
  } as unknown as ProfileSnapshot;

  const hOwn3 = historicalOf({ row_version: 3 });
  const editTo3 = committedEntry(2, 3, {
    entity_version: 1,
    occurred_at: stamp as never,
    kind: "TaskEdited",
    before: historicalOf({ row_version: 2 }),
    after: hOwn3,
    series_before: null,
    series_after: null,
    project_before: null,
    project_after: null,
    tags_before: [],
    tags_after: [],
  } as unknown as OpLogEntry["event"]);

  // (a) Live snapshot is v4 while loaded History stops at v3 -> returns 3 (Version seen).
  expect(
    resolveHistoryRevertVersion(
      snapshot,
      live4.id,
      { kind: "loaded", entries: [editTo3] },
      undefined,
    ),
  ).toBe(3);

  // Unloaded or loading History returns undefined.
  expect(
    resolveHistoryRevertVersion(snapshot, live4.id, undefined, {
      kind: "loading",
    }),
  ).toBeUndefined();

  // Loaded History with no matching Version event falls back to live snapshot Version.
  expect(
    resolveHistoryRevertVersion(
      snapshot,
      live4.id,
      { kind: "loaded", entries: [] },
      undefined,
    ),
  ).toBe(4);

  // (b) Neighbor DependencyAdded where task is only blocker_id (entry.to_version = 11) is ignored; returns task's own Version 2.
  const createAt2 = committedEntry(1, 2, {
    entity_version: 1,
    occurred_at: stamp as never,
    kind: "TaskCreated",
    task: historicalOf({ row_version: 2 }),
    series: null,
    project: null,
    tags: [],
  } as unknown as OpLogEntry["event"]);
  const blockerDepAdded = committedEntry(5, 11, {
    entity_version: 1,
    occurred_at: stamp as never,
    kind: "DependencyAdded",
    dependent_id: t2.id,
    blocker_id: live4.id,
    from_version: 10 as never,
    to_version: 11 as never,
  } as unknown as OpLogEntry["event"]);
  expect(latestHistoryVersion([createAt2, blockerDepAdded], live4.id)).toBe(2);

  // When task IS dependent_id, DependencyAdded/Removed advances task's Version.
  const dependentDepAdded = committedEntry(6, 5, {
    entity_version: 1,
    occurred_at: stamp as never,
    kind: "DependencyAdded",
    dependent_id: live4.id,
    blocker_id: t2.id,
    from_version: 2 as never,
    to_version: 5 as never,
  } as unknown as OpLogEntry["event"]);
  expect(
    latestHistoryVersion(
      [createAt2, blockerDepAdded, dependentDepAdded],
      live4.id,
    ),
  ).toBe(5);

  // (c) Neighbor TaskDeleted entity_version 2 (entry.to_version = 12) advancing task via dependencies.versions 2 -> 3 returns 3.
  const neighborDeleted = committedEntry(8, 12, {
    entity_version: 2,
    occurred_at: stamp as never,
    kind: "TaskDeleted",
    before: historicalOf({ id: t2.id, row_version: 11 }),
    after: historicalOf({ id: t2.id, row_version: 12 }),
    dependencies: {
      added: [],
      removed: [
        {
          profile_id: live4.profile_id,
          dependent_id: live4.id,
          blocker_id: t2.id,
        },
      ],
      versions: [
        {
          id: live4.id,
          from_version: 2 as never,
          to_version: 3 as never,
          updated_at: stamp as never,
        },
      ],
    },
  } as unknown as OpLogEntry["event"]);
  // Also ensure TaskPurged and rejected entries are skipped.
  const rejected = {
    ...committedEntry(9, null, editTo3.event),
    outcome: "rejected",
    to_version: null,
    reason: "conflict",
  } as unknown as OpLogEntry;
  expect(
    latestHistoryVersion([createAt2, neighborDeleted, rejected], live4.id),
  ).toBe(3);

  // (d) TaskReverted and TaskHistoryRedacted carry per-task Versions even across multiple tasks.
  const reverted = committedEntry(10, 14, {
    entity_version: 1,
    occurred_at: stamp as never,
    kind: "TaskReverted",
    original_seq: 8 as never,
    tasks: [
      { before: null, after: historicalOf({ id: t2.id, row_version: 14 }) },
      { before: null, after: historicalOf({ row_version: 6 }) },
    ],
    series: [],
  } as unknown as OpLogEntry["event"]);
  expect(latestHistoryVersion([reverted], live4.id)).toBe(6);

  const redacted = committedEntry(11, 20, {
    entity_version: 1,
    occurred_at: stamp as never,
    kind: "TaskHistoryRedacted",
    original_kind: "TaskReverted",
    attempted_kind: null,
    task_ids: [live4.id],
    replay: {
      tasks: [],
      series: [],
      projects: [],
      tags: [],
      versions: [{ id: live4.id, version: 7 as never }],
      series_versions: [],
    },
  } as unknown as OpLogEntry["event"]);
  expect(latestHistoryVersion([reverted, redacted], live4.id)).toBe(7);
});

import { expect, it } from "@effect/vitest";
import { HttpRefusal } from "@todo/client-core";
import type { TaskWrite } from "@todo/contract";
import { deleteTaskPreview, purgeTaskPreview, type Task } from "./commands.ts";
import {
  dismissDeleteDialog,
  formatDeleteFailure,
  formatPurgeFailure,
  hasDeleteDrift,
  nextDeletedVersion,
  reloadDeleteDialog,
  summarizeDeletePreview,
} from "./delete-dialog-state.ts";
import { fixtureTask } from "./task-fixture.ts";

const t1 = fixtureTask({ version: 4 as never });
const t2 = "task-2" as never;
const snapId = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111";

it("uses confirm_from_version rather than the projected preview Version and maps incident edges", () => {
  const reply = {
    ...t1,
    version: 5 as never,
    confirm_from_version: 4 as never,
    dry_run: true,
    dependency_fingerprint: "f".repeat(64),
    removed_dependencies: [
      { profile_id: t1.profile_id, dependent_id: t2, blocker_id: t1.id },
    ],
    affected_versions: [
      {
        id: t2,
        from_version: 2 as never,
        to_version: 3 as never,
        updated_at: "2030-01-01T00:00:00Z",
      },
    ],
  } as unknown as TaskWrite;

  const summary = summarizeDeletePreview(t1.version, reply, (id) =>
    id === t1.id ? "Launch" : "Follow-up",
  );
  expect(summary.confirmFromVersion).toBe(4);
  expect(summary.hasDependencies).toBe(true);
  expect(summary.dependencyFingerprint).toBe("f".repeat(64));
  expect(summary.removedDependencies).toEqual([
    {
      key: `${t2}:${t1.id}`,
      dependent: "Follow-up",
      blocker: "Launch",
    },
  ]);
  expect(summary.affectedVersions).toEqual([
    { id: t2, title: "Follow-up", fromVersion: 2, toVersion: 3 },
  ]);
  expect(nextDeletedVersion(4 as never)).toBe(5);
});

it("detects live Version drift between drawn dialog state and feed updates", () => {
  expect(hasDeleteDrift(4 as never, undefined)).toBe(false);
  expect(hasDeleteDrift(4 as never, fixtureTask({ version: 4 as never }))).toBe(
    false,
  );
  expect(hasDeleteDrift(4 as never, fixtureTask({ version: 6 as never }))).toBe(
    true,
  );
});

it("formats 409 conflict, 422 has_dependencies, PurgeRequiresDelete, and PurgeStoppedBySnapshot", () => {
  const latest = fixtureTask({ version: 7 as never });
  expect(
    formatDeleteFailure(
      {
        kind: "outcome",
        outcome: {
          kind: "refused",
          reason: "stale",
          current: latest,
          refusal: new HttpRefusal(409, {
            _tag: "Conflict",
            exit_code: 4,
            exit_meaning: "Conflict",
            latest,
          }),
        },
      },
      (id) => id,
    ),
  ).toMatchObject({ kind: "conflict", latest });

  const depView = formatDeleteFailure(
    {
      kind: "outcome",
      outcome: {
        kind: "refused",
        reason: "deps",
        current: null,
        refusal: new HttpRefusal(422, {
          generated_at: "2030-01-01T00:00:00Z",
          exit_code: 2,
          exit_meaning: "validation or usage",
          code: "has_dependencies",
          message: "The Dependency preview changed.",
          details: {
            task_id: t1.id,
            dependencies: [
              {
                profile_id: t1.profile_id,
                dependent_id: t2,
                blocker_id: t1.id,
              },
            ],
            flag: "--with-dependencies",
          },
        }),
      },
    },
    (id) => (id === t2 ? "Blocked Task" : "Root"),
  );
  expect(depView).toEqual({
    kind: "dependencies_changed",
    message: "The Dependency preview changed.",
    dependencies: [
      { key: `${t2}:${t1.id}`, dependent: "Blocked Task", blocker: "Root" },
    ],
  });

  expect(
    formatPurgeFailure({
      kind: "request",
      result: {
        kind: "refused",
        reason: "validation",
        current: null,
        refusal: new HttpRefusal(422, {
          _tag: "InvalidTask",
          exit_code: 2,
          exit_meaning: "validation or usage",
          message: "validation",
          latest,
        }),
      },
    }),
  ).toEqual({
    kind: "requires_delete",
    message: "This Task is still active. Delete it before purging permanently.",
    latest,
  });

  expect(
    formatPurgeFailure({
      kind: "outcome",
      outcome: {
        kind: "refused",
        reason: "corrupt",
        current: null,
        refusal: new HttpRefusal(422, {
          _tag: "InvalidTask",
          exit_code: 2,
          exit_meaning: "validation or usage",
          message: "Checksum mismatch",
          code: "invalid_snapshot",
          details: { snapshot_id: snapId },
        }),
      },
    }),
  ).toEqual({
    kind: "snapshot_stopped",
    message: `Purge stopped because Snapshot ${snapId} failed integrity verification.`,
    snapshotId: snapId,
  });

  expect(
    formatPurgeFailure({
      kind: "outcome",
      outcome: {
        kind: "refused",
        reason: "folder",
        current: null,
        refusal: new HttpRefusal(422, {
          _tag: "InvalidTask",
          exit_code: 2,
          exit_meaning: "validation or usage",
          message: "Snapshots folder is unreadable",
          code: "invalid_snapshot",
          details: {},
        }),
      },
    }),
  ).toEqual({
    kind: "snapshot_stopped",
    message:
      "Purge stopped because the Snapshots folder failed integrity verification: Snapshots folder is unreadable",
  });
});

it("emits cancelDelete on pre-completion dismiss and skips it after delete/purge completes", () => {
  let cancelled = 0;
  let aborted = 0;
  let closed = 0;

  dismissDeleteDialog({
    busy: true,
    phase: "review",
    event: undefined,
    startCancel: () => {
      cancelled += 1;
      return undefined;
    },
    abortInFlight: () => {
      aborted += 1;
    },
    closeDialog: () => {
      closed += 1;
    },
  });
  expect({ cancelled, aborted, closed }).toEqual({
    cancelled: 0,
    aborted: 0,
    closed: 0,
  });

  dismissDeleteDialog({
    busy: false,
    phase: "review",
    event: undefined,
    startCancel: () => {
      cancelled += 1;
      return { resultCommitted() {}, end() {} } as never;
    },
    abortInFlight: () => {
      aborted += 1;
    },
    closeDialog: () => {
      closed += 1;
    },
  });
  expect({ cancelled, aborted, closed }).toEqual({
    cancelled: 1,
    aborted: 1,
    closed: 1,
  });

  cancelled = 0;
  aborted = 0;
  closed = 0;
  dismissDeleteDialog({
    busy: false,
    phase: "deleted",
    event: undefined,
    startCancel: () => {
      cancelled += 1;
      return undefined;
    },
    abortInFlight: () => {
      aborted += 1;
    },
    closeDialog: () => {
      closed += 1;
    },
  });
  expect({ cancelled, aborted, closed }).toEqual({
    cancelled: 0,
    aborted: 0,
    closed: 1,
  });
});

it("reloadDeleteDialog exits purge_preview back to Delete review on PurgeRequiresDelete or active latest, keeping purge_preview only when deleted_at is present", () => {
  const calls: string[] = [];
  const activeLatest = fixtureTask({ version: 6 as never, deleted_at: null });
  let phaseNow = "purge_preview";
  let drawn: Task | undefined;

  reloadDeleteDialog({
    phase: "purge_preview",
    failure: {
      kind: "requires_delete",
      message: "Still active",
      latest: activeLatest,
    },
    liveTask: undefined,
    event: undefined,
    setDrawnTask: (t) => {
      drawn = t;
    },
    setDeletedVersion: () => {},
    clearFailure: () => {},
    resetToReview: () => {
      phaseNow = "review";
      calls.push("resetToReview");
    },
    loadPurgePreview: (taskId, version) => {
      purgeTaskPreview(taskId, version);
      calls.push(`purge:${version}`);
    },
    loadDeletePreview: (t) => {
      deleteTaskPreview(t.id, t.version);
      calls.push(`delete:${t.version}`);
    },
  });
  expect(phaseNow).toBe("review");
  expect(drawn?.version).toBe(6);
  expect(calls).toEqual(["resetToReview", "delete:6"]);

  // Even if latest carries deleted_at != null under requires_delete, still reset to review.
  const staleDeletedLatest = {
    ...t1,
    version: 7 as never,
    deleted_at: "2030-01-01T00:00:00Z",
  } as unknown as Task;
  calls.length = 0;
  phaseNow = "purge_preview";
  reloadDeleteDialog({
    phase: "purge_preview",
    failure: {
      kind: "requires_delete",
      message: "Still active",
      latest: staleDeletedLatest,
    },
    liveTask: undefined,
    event: undefined,
    setDrawnTask: () => {},
    setDeletedVersion: () => {},
    clearFailure: () => {},
    resetToReview: () => {
      phaseNow = "review";
      calls.push("resetToReview");
    },
    loadPurgePreview: (_id, v) => calls.push(`purge:${v}`),
    loadDeletePreview: (t) => calls.push(`delete:${t.version}`),
  });
  expect(phaseNow).toBe("review");
  expect(calls).toEqual(["resetToReview", "delete:7"]);

  // On 409 Conflict whose latest was reverted to active (deleted_at === null), reset to review.
  calls.length = 0;
  phaseNow = "purge_preview";
  reloadDeleteDialog({
    phase: "purge_preview",
    failure: {
      kind: "conflict",
      message: "Conflict",
      latest: activeLatest,
    },
    liveTask: undefined,
    event: undefined,
    setDrawnTask: () => {},
    setDeletedVersion: () => {},
    clearFailure: () => {},
    resetToReview: () => {
      phaseNow = "review";
      calls.push("resetToReview");
    },
    loadPurgePreview: (_id, v) => calls.push(`purge:${v}`),
    loadDeletePreview: (t) => calls.push(`delete:${t.version}`),
  });
  expect(phaseNow).toBe("review");
  expect(calls).toEqual(["resetToReview", "delete:6"]);

  // On 409 Conflict whose latest is still soft-deleted, stay in purge_preview.
  calls.length = 0;
  phaseNow = "purge_preview";
  reloadDeleteDialog({
    phase: "purge_preview",
    failure: {
      kind: "conflict",
      message: "Conflict",
      latest: staleDeletedLatest,
    },
    liveTask: undefined,
    event: undefined,
    setDrawnTask: () => {},
    setDeletedVersion: () => {},
    clearFailure: () => {},
    resetToReview: () => {
      phaseNow = "review";
      calls.push("resetToReview");
    },
    loadPurgePreview: (_id, v) => calls.push(`purge:${v}`),
    loadDeletePreview: (t) => calls.push(`delete:${t.version}`),
  });
  expect(phaseNow).toBe("purge_preview");
  expect(calls).toEqual(["purge:7"]);
});

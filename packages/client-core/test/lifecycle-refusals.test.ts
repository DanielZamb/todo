import { expect, it } from "@effect/vitest";
import { TaskId, Version } from "@todo/domain";
import {
  decodeConflictBody,
  decodeDependencyRefusal,
  decodeExternalIdConflict,
  decodeHasDependenciesRefusal,
  decodeInvalidTaskMessage,
  decodePurgeRequiresDelete,
  decodePurgeStoppedBySnapshot,
  decodeRevertDependencyRefusal,
} from "../src/index.ts";
import { task } from "./sync-fixture.ts";

const exitValidation = {
  exit_code: 2,
  exit_meaning: "validation or usage",
} as const;
const stamp = "2030-01-01T00:00:00.000Z";
const taskA = TaskId.make("task-a");
const taskB = TaskId.make("task-b");
const snapId = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111";

it("decodes Conflict bodies for TaskVersion conflicts and creates", () => {
  const latest = task(taskA, undefined, { version: Version.make(4) });
  expect(
    decodeConflictBody({
      _tag: "Conflict",
      exit_code: 4,
      exit_meaning: "Conflict",
      latest,
    }),
  ).toMatchObject({
    _tag: "Conflict",
    exit_code: 4,
    exit_meaning: "Conflict",
    latest,
  });
  expect(
    decodeConflictBody({
      _tag: "Conflict",
      exit_code: 4,
      exit_meaning: "Conflict",
      latest: null,
    }),
  ).toMatchObject({ latest: null });
  expect(decodeConflictBody({ message: "nope" })).toBeUndefined();
});

it("separates has_dependencies from revert dependency errors", () => {
  const hasDeps = {
    ...exitValidation,
    generated_at: stamp,
    code: "has_dependencies",
    message: "Use --with-dependencies to delete this Task.",
    details: {
      task_id: taskA,
      dependencies: [
        { profile_id: "work", dependent_id: taskB, blocker_id: taskA },
      ],
      flag: "--with-dependencies",
    },
  };
  expect(decodeHasDependenciesRefusal(hasDeps)?.code).toBe("has_dependencies");
  expect(decodeRevertDependencyRefusal(hasDeps)).toBeUndefined();

  const doneTask = task(taskB, undefined, { status: "done" });
  const blocksDone = {
    ...exitValidation,
    generated_at: stamp,
    code: "blocks_done_task",
    message: "Reverting would make a done Task depend on an open Task.",
    details: {
      task_id: taskA,
      done_dependents: [doneTask],
      follow_up_depends_on: taskA,
    },
  };
  expect(decodeRevertDependencyRefusal(blocksDone)?.code).toBe(
    "blocks_done_task",
  );
  expect(decodeHasDependenciesRefusal(blocksDone)).toBeUndefined();
  expect(decodeDependencyRefusal(blocksDone)?.code).toBe("blocks_done_task");
});

it("decodes PurgeRequiresDelete, PurgeStoppedBySnapshot, external_id conflicts, and plain InvalidTaskInput", () => {
  const live = task(taskA);
  const requiresDelete = {
    _tag: "InvalidTask",
    ...exitValidation,
    message: "validation",
    latest: live,
  };
  expect(decodePurgeRequiresDelete(requiresDelete)?.latest).toEqual(live);
  expect(decodePurgeStoppedBySnapshot(requiresDelete)).toBeUndefined();
  expect(decodeExternalIdConflict(requiresDelete)).toBeUndefined();

  const stoppedWithId = {
    _tag: "InvalidTask",
    ...exitValidation,
    message: `Snapshot ${snapId} failed checksum verification`,
    code: "invalid_snapshot",
    details: { snapshot_id: snapId },
  };
  expect(decodePurgeStoppedBySnapshot(stoppedWithId)?.details.snapshot_id).toBe(
    snapId,
  );

  const stoppedFolder = {
    _tag: "InvalidTask",
    ...exitValidation,
    message: "Snapshots folder is corrupted",
    code: "invalid_snapshot",
    details: {},
  };
  expect(decodePurgeStoppedBySnapshot(stoppedFolder)?.details).toEqual({});
  expect(decodePurgeRequiresDelete(stoppedFolder)).toBeUndefined();

  const extConflict = {
    _tag: "InvalidTask",
    ...exitValidation,
    message: '"Home" already has a Task with external id "ext-1".',
    details: { external_id: "ext-1", profile_id: "home" },
  };
  expect(decodeExternalIdConflict(extConflict)?.details).toEqual({
    external_id: "ext-1",
    profile_id: "home",
  });
  expect(
    decodeInvalidTaskMessage({
      _tag: "InvalidTask",
      ...exitValidation,
      message: "task_purged",
    }),
  ).toBe("task_purged");
  expect(decodeInvalidTaskMessage(null)).toBeUndefined();
});

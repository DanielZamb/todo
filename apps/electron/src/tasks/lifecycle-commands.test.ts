import { expect, it } from "@effect/vitest";
import { interactionBudgets } from "@todo/profiler";
import {
  copyTaskCommit,
  copyTaskPreview,
  deleteTaskCommit,
  deleteTaskPreview,
  moveTaskCommit,
  moveTaskPreview,
  type ProfileId,
  purgeTaskCommit,
  purgeTaskPreview,
  revertTask,
  type Task,
} from "./commands.ts";
import {
  deleteInteraction,
  revertInteraction,
  transferInteraction,
} from "./lifecycle-interactions.ts";
import { fixtureTask } from "./task-fixture.ts";

const task = fixtureTask({ version: 5 as Task["version"] });
const profile = task.profile_id;
const dest = "home" as ProfileId;
const fp = "a".repeat(64);

it("wires all 9 lifecycle HTTP calls with exact params, query, and payload fields", () => {
  const calls: Array<{ readonly op: string; readonly arg: unknown }> = [];
  const api = {
    tasks: {
      delete: (arg: unknown) => {
        calls.push({ op: "delete", arg });
        return "delete" as never;
      },
      purge: (arg: unknown) => {
        calls.push({ op: "purge", arg });
        return "purge" as never;
      },
      move: (arg: unknown) => {
        calls.push({ op: "move", arg });
        return "move" as never;
      },
      copy: (arg: unknown) => {
        calls.push({ op: "copy", arg });
        return "copy" as never;
      },
      revert: (arg: unknown) => {
        calls.push({ op: "revert", arg });
        return "revert" as never;
      },
    },
  };

  deleteTaskPreview(task.id, task.version)(api as never, profile);
  deleteTaskCommit(task.id, task.version)(api as never, profile);
  deleteTaskCommit(task.id, task.version, {
    withDependencies: true,
    dependencyFingerprint: fp,
  })(api as never, profile);
  purgeTaskPreview(task.id, task.version)(api as never, profile);
  purgeTaskCommit(task.id, task.version)(api as never, profile);
  moveTaskPreview(task.id, task.version, dest)(api as never, profile);
  moveTaskCommit(task.id, task.version, dest)(api as never, profile);
  copyTaskPreview(task.id, task.version, dest)(api as never, profile);
  copyTaskCommit(task.id, task.version, dest)(api as never, profile);
  revertTask(task.id, task.version, 42 as never)(api as never, profile);

  expect(calls).toEqual([
    {
      op: "delete",
      arg: {
        params: { profile, task: task.id },
        query: { from_version: 5, dry_run: true },
      },
    },
    {
      op: "delete",
      arg: {
        params: { profile, task: task.id },
        query: { from_version: 5, dry_run: false },
      },
    },
    {
      op: "delete",
      arg: {
        params: { profile, task: task.id },
        query: {
          from_version: 5,
          dry_run: false,
          with_dependencies: true,
          dependency_fingerprint: fp,
        },
      },
    },
    {
      op: "purge",
      arg: {
        params: { profile, task: task.id },
        payload: { from_version: 5, dry_run: true },
      },
    },
    {
      op: "purge",
      arg: {
        params: { profile, task: task.id },
        payload: { from_version: 5, dry_run: false },
      },
    },
    {
      op: "move",
      arg: {
        params: { profile, task: task.id },
        payload: { from_version: 5, destination_profile: dest, dry_run: true },
      },
    },
    {
      op: "move",
      arg: {
        params: { profile, task: task.id },
        payload: {
          from_version: 5,
          destination_profile: dest,
          dry_run: false,
        },
      },
    },
    {
      op: "copy",
      arg: {
        params: { profile, task: task.id },
        payload: { from_version: 5, destination_profile: dest, dry_run: true },
      },
    },
    {
      op: "copy",
      arg: {
        params: { profile, task: task.id },
        payload: {
          from_version: 5,
          destination_profile: dest,
          dry_run: false,
        },
      },
    },
    {
      op: "revert",
      arg: {
        params: { profile, task: task.id },
        payload: { from_version: 5, seq: 42 },
      },
    },
  ]);
});

it("maps all 15 I13/I14/I15 lifecycle categories to Budget rows", () => {
  const all = [
    ...Object.values(transferInteraction),
    ...Object.values(deleteInteraction),
    ...Object.values(revertInteraction),
  ];
  expect(all).toHaveLength(15);
  for (const { inventory_id, subtype } of all) {
    const row = interactionBudgets.find(
      (entry) =>
        entry.inventory_id === inventory_id && entry.subtype === subtype,
    );
    expect(row, `${inventory_id}:${subtype}`).toBeDefined();
  }
});

import { expect, it } from "@effect/vitest";
import { HttpRefusal } from "@todo/client-core";
import { formatRevertRefusal } from "./history-revert-state.ts";
import { fixtureTask } from "./task-fixture.ts";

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

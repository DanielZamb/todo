import { expect, it } from "@effect/vitest";
import { HttpRefusal, revertTarget } from "@todo/client-core";
import { Task } from "@todo/contract";
import { Schema } from "effect";
import { task } from "../../../packages/client-core/test/sync-fixture.ts";
import { CliFailure } from "../src/output.ts";
import { revertFailure, withoutAttachments } from "../src/task-revert.ts";
import { created } from "./fixture-operation-rows.ts";

const profile = "m63-a" as never;
const row = (event: object) => ({ ...created, event }) as never;
const taskOf = (id: string) => ({ ...created.event.task, id }) as never;

it("addresses the Task an operation changed, as candidate 15 does", () => {
  expect(revertTarget(row(created.event), profile)).toBe(created.event.task.id);
  expect(
    revertTarget(
      row({
        kind: "TaskDeleted",
        before: taskOf("before"),
        after: taskOf("after"),
      }),
      profile,
    ),
  ).toBe("after");
  expect(
    revertTarget(
      row({ kind: "TaskMovedOut", task: taskOf("departed") }),
      profile,
    ),
  ).toBe("departed");
  for (const kind of ["DependencyAdded", "DependencyRemoved"])
    expect(
      revertTarget(
        row({
          kind,
          dependent_id: "dependent",
          blocker_id: "blocker",
          from_version: 1,
          to_version: 2,
        }),
        profile,
      ),
    ).toBe("dependent");
  for (const kind of [
    "AuthChanged",
    "ProfileDeleted",
    "ReminderFired",
    "DatabaseRestored",
  ])
    expect(revertTarget(row({ kind }), profile)).toBeNull();
});

const refusal = (status: number, body: object) => new HttpRefusal(status, body);
const live = Schema.encodeSync(Task)(
  task("t", undefined, { version: 4 as never }),
);

it("gives Revert candidate 15's refusals, not the other writes'", async () => {
  const notFound = await revertFailure(
    refusal(404, {
      _tag: "NotFound",
      message: "Task not found in Profile work",
      exit_code: 3,
      exit_meaning: "not found or auth missing",
    }),
    async () => new CliFailure(1, "unused", "unused"),
  );
  expect(notFound).toMatchObject({
    exitCode: 3,
    code: "not_found",
    message: "Task not found. Read todo list.",
  });
  for (const reason of ["task_purged", "invalid_revert"]) {
    const refused = await revertFailure(
      refusal(422, {
        _tag: "InvalidTask",
        exit_code: 2,
        exit_meaning: "validation or usage",
        message: reason,
      }),
      async () => new CliFailure(1, "unused", "unused"),
    );
    expect(refused).toMatchObject({
      exitCode: 2,
      code: reason,
      message:
        "Revert refused. Read the current Task and its History before retrying.",
    });
  }
  const stale = await revertFailure(
    refusal(409, {
      _tag: "Conflict",
      exit_code: 4,
      exit_meaning: "Conflict",
      latest: live,
    }),
    async () => new CliFailure(4, "occ_conflict", "rebuilt"),
  );
  expect(stale).toMatchObject({
    exitCode: 4,
    code: "occ_conflict",
    message: "rebuilt",
  });
  expect(
    await revertFailure(
      new Error("other"),
      async () => new CliFailure(1, "x", "x"),
    ),
  ).toBeUndefined();
  expect(
    await revertFailure(
      refusal(500, {}),
      async () => new CliFailure(1, "x", "x"),
    ),
  ).toBeUndefined();
});

it("prints a reverted Task without an attachments list, as candidate 15's store holds it", () => {
  const base = Schema.encodeSync(Task)(task("t", undefined, {}));
  const live = { ...base, attachments: [] as readonly object[] };
  expect(Object.keys(live)).toContain("attachments");
  const plain = withoutAttachments(live);
  expect(Object.keys(plain)).not.toContain("attachments");
  expect(plain).toMatchObject({ id: "t", title: base.title });
  expect(Object.keys(plain)).toHaveLength(Object.keys(live).length - 1);
  // Non-empty lists go too: candidate 15 never prints one for a Revert.
  expect(
    Object.keys(withoutAttachments({ ...live, attachments: [{ id: "a" }] })),
  ).not.toContain("attachments");
});

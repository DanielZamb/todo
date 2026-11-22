import { expect, it } from "@effect/vitest";
import { HttpRefusal } from "@todo/client-core";
import { Task } from "@todo/contract";
import { Schema } from "effect";
import { task } from "../../../packages/client-core/test/sync-fixture.ts";
import { CliFailure } from "../src/output.ts";
import {
  refusedResult,
  type TransferResult,
  transferReport,
  transferText,
} from "../src/task-transfer.ts";

const edge = {
  profile_id: "work",
  dependent_id: "dependent",
  blocker_id: "source",
};
const moved: TransferResult = {
  source_id: "source",
  target_id: "source",
  outcome: "moved",
  occurrence_as_plain_task: false,
};
const conflict: TransferResult = {
  source_id: "stale",
  target_id: null,
  outcome: "conflict",
  occurrence_as_plain_task: false,
  current_version: 4,
};
const missing: TransferResult = {
  source_id: "gone",
  target_id: null,
  outcome: "not-found",
  occurrence_as_plain_task: false,
  message: "Task not found in Profile work (work). Run todo list.",
  details: { task_id: "gone" },
};
const rejected: TransferResult = {
  source_id: "same",
  target_id: null,
  outcome: "validation",
  occurrence_as_plain_task: true,
  message: "Copy needs a different Profile.",
};

it("prints candidate 15's Markdown line by line, then the exit line of a failed batch", () => {
  expect(transferText([moved], false)).toBe("source: moved -> source\n");
  expect(
    transferText(
      [
        {
          ...moved,
          removed_dependencies: [edge as never],
          occurrence_as_plain_task: true,
        },
      ],
      false,
    ),
  ).toBe(
    "source: moved -> source (Occurrence becomes a plain Task)\ndependent depended on source\n",
  );
  expect(transferText([moved, conflict], true)).toBe(
    "source: moved -> source\nstale: conflict (current Version 4)\nerror 4 - Conflict\n",
  );
  expect(transferText([missing], true)).toBe(
    "gone: not-found: Task not found in Profile work (work). Run todo list.\nerror 3 - not found or auth missing\n",
  );
  expect(transferText([rejected], true)).toBe(
    "same: validation: Copy needs a different Profile. (Occurrence becomes a plain Task)\nerror 2 - validation or usage\n",
  );
  // The worst refusal names the batch: a Conflict beats a missing Task beats the rest.
  expect(
    transferText([rejected, missing, conflict], true).endsWith(
      "error 4 - Conflict\n",
    ),
  ).toBe(true);
  expect(
    transferText([rejected, missing], true).endsWith(
      "error 3 - not found or auth missing\n",
    ),
  ).toBe(true);
});

it("reports a clean batch without failure fields and a failed one with them, in candidate 15's order", () => {
  const clean = transferReport([moved], false, undefined);
  expect(clean.failed).toBe(false);
  expect(Object.keys(clean.report)).toEqual([
    "generated_at",
    "dry_run",
    "results",
  ]);
  expect(clean.report.dry_run).toBe(false);
  const stale = transferReport([moved, conflict], false, {
    current_version: 4,
    latest: { id: "stale" },
  });
  expect(stale).toMatchObject({ failed: true, exit: 4 });
  expect(Object.keys(stale.report)).toEqual([
    "generated_at",
    "dry_run",
    "results",
    "exit_code",
    "exit_meaning",
    "code",
    "message",
    "details",
  ]);
  expect(stale.report).toMatchObject({
    exit_code: 4,
    exit_meaning: "Conflict",
    code: "occ_conflict",
    message: "A Task changed. Retry with its current Version.",
    details: { current_version: 4, latest: { id: "stale" } },
  });
  const absent = transferReport([missing], false, undefined);
  expect(absent.report).toMatchObject({
    exit_code: 3,
    code: "not_found",
    message: "Task not found in Profile work (work). Run todo list.",
    details: { task_id: "gone" },
  });
  const invalid = transferReport([rejected], false, undefined);
  expect(invalid.report).toMatchObject({
    exit_code: 2,
    code: "invalid_args",
    message: "Copy needs a different Profile.",
  });
  expect(Object.keys(invalid.report)).not.toContain("details");
  expect(
    Object.keys(
      transferReport([{ ...rejected, message: "" }], false, undefined).report,
    ),
  ).toContain("message");
  expect(
    transferReport(
      [{ ...rejected, message: undefined } as never],
      false,
      undefined,
    ).report,
  ).toMatchObject({
    message: "Some Tasks could not be transferred. Check their outcomes.",
  });
});

const live = Schema.encodeSync(Task)(
  task("t", undefined, { version: 4 as never }),
);
const refusal = (status: number, body: object) => new HttpRefusal(status, body);
const lookup = () =>
  new CliFailure(3, "not_found", "Task not found in Profile work (work).", {
    profile: { id: "work", name: "work" },
    task_id: "t",
  });

it("turns each refusal of one Task into candidate 15's outcome", () => {
  expect(
    refusedResult(
      refusal(409, {
        _tag: "Conflict",
        exit_code: 4,
        exit_meaning: "Conflict",
        latest: live,
      }),
      "t",
      true,
      lookup,
    ),
  ).toEqual({
    source_id: "t",
    target_id: null,
    occurrence_as_plain_task: true,
    outcome: "conflict",
    current_version: 4,
  });
  expect(refusedResult(refusal(409, {}), "t", false, lookup)).toEqual({
    source_id: "t",
    target_id: null,
    occurrence_as_plain_task: false,
    outcome: "conflict",
  });
  expect(
    refusedResult(
      refusal(404, {
        _tag: "NotFound",
        message: "Task not found",
        exit_code: 3,
        exit_meaning: "not found or auth missing",
      }),
      "t",
      true,
      lookup,
    ),
  ).toEqual({
    source_id: "t",
    target_id: null,
    occurrence_as_plain_task: false,
    outcome: "not-found",
    message: "Task not found in Profile work (work).",
    details: { profile: { id: "work", name: "work" }, task_id: "t" },
  });
  const invalid = (body: object) =>
    refusedResult(
      refusal(422, {
        _tag: "InvalidTask",
        exit_code: 2,
        exit_meaning: "validation or usage",
        ...body,
      }),
      "t",
      false,
      lookup,
    );
  expect(invalid({ message: "validation" })).toEqual({
    source_id: "t",
    target_id: null,
    occurrence_as_plain_task: false,
    outcome: "validation",
  });
  expect(invalid({ message: "Copy needs a different Profile." })).toMatchObject(
    {
      outcome: "validation",
      message: "Copy needs a different Profile.",
    },
  );
  expect(
    invalid({
      message:
        '"Work" already has a Task with external id "x". Choose another Profile.',
      details: { external_id: "x", profile_id: "work" },
    }),
  ).toEqual({
    source_id: "t",
    target_id: null,
    occurrence_as_plain_task: false,
    outcome: "external_id_conflict",
    message:
      '"Work" already has a Task with external id "x". Choose another Profile.',
    details: { external_id: "x", profile_id: "work" },
  });
  // Anything else is not a per-Task refusal: the batch stops.
  expect(refusedResult(refusal(500, {}), "t", false, lookup)).toBeUndefined();
  expect(refusedResult(refusal(403, {}), "t", false, lookup)).toBeUndefined();
});

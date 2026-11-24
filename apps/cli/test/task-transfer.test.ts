import { expect, it } from "@effect/vitest";
import { HttpRefusal } from "@todo/client-core";
import { Task } from "@todo/contract";
import { Schema } from "effect";
import { task } from "../../../packages/client-core/test/sync-fixture.ts";
import { CliFailure, printJson } from "../src/output.ts";
import {
  higherPosition,
  refusedResult,
  sentVersion,
  type TransferResult,
  transferProblem,
  transferReport,
  transferredRow,
  transferText,
} from "../src/task-transfer.ts";
import { TransferPrint } from "../src/transfer-schema.ts";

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
  details: {
    profile: { id: "work" as never, name: "work" },
    task_id: "gone",
    recovery: "Run todo list.",
  },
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
    current_version: 4 as never,
    latest: { id: "stale" } as never,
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
    profile: { id: "work" as never, name: "work" },
    task_id: "t",
    recovery: "Run todo list.",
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
      4,
    ),
  ).toEqual({
    source_id: "t",
    target_id: null,
    occurrence_as_plain_task: true,
    outcome: "conflict",
    current_version: 4,
  });
  expect(refusedResult(refusal(409, {}), "t", false, lookup, 4)).toEqual({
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
      4,
    ),
  ).toEqual({
    source_id: "t",
    target_id: null,
    occurrence_as_plain_task: false,
    outcome: "not-found",
    message: "Task not found in Profile work (work).",
    details: {
      profile: { id: "work", name: "work" },
      task_id: "t",
      recovery: "Run todo list.",
    },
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
      4,
    );
  // The 422 body carries no Task, so the row's Version is the one the cut held.
  expect(invalid({ message: "validation" })).toEqual({
    source_id: "t",
    target_id: null,
    occurrence_as_plain_task: false,
    outcome: "validation",
    current_version: 4,
  });
  expect(invalid({ message: "Copy needs a different Profile." })).toMatchObject(
    {
      outcome: "validation",
      current_version: 4,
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
    current_version: 4,
    message:
      '"Work" already has a Task with external id "x". Choose another Profile.',
    details: { external_id: "x", profile_id: "work" },
  });
  // Anything else is not a per-Task refusal: the batch stops.
  expect(
    refusedResult(refusal(500, {}), "t", false, lookup, 4),
  ).toBeUndefined();
  expect(
    refusedResult(refusal(403, {}), "t", false, lookup, 4),
  ).toBeUndefined();
});

const fine = {
  expected: undefined as number | undefined,
  to: "work",
  ids: ["t"],
  selectors: ["", "", "", ""] as [string, string, string, string],
  flags: false,
};

it("checks a move or copy's own arguments in candidate 15's order, before any request", () => {
  const problem = (change: Partial<typeof fine>) =>
    transferProblem({ ...fine, ...change });
  expect(problem({})).toBeUndefined();
  expect(problem({ ids: [], selectors: ["done", "", "", ""] })).toBeUndefined();
  expect(problem({ ids: [], flags: true })).toBeUndefined();
  for (const expected of [0, -1, 1.5, Number.NaN, 2 ** 60])
    expect(problem({ expected })).toMatchObject({
      exitCode: 2,
      code: "invalid_args",
      message: "--expected-version must be a positive Version",
    });
  expect(problem({ expected: 2 })).toBeUndefined();
  expect(problem({ to: "" })).toMatchObject({
    exitCode: 2,
    code: "invalid_args",
    message: "--to <profile> is required",
  });
  expect(problem({ ids: [] })).toMatchObject({
    exitCode: 2,
    code: "invalid_args",
    message:
      "provide Task ids or a filter such as --project, --tag or --status",
  });
  expect(problem({ ids: [], selectors: ["later", "", "", ""] })).toMatchObject({
    exitCode: 2,
    message: "--status must be open, done, cancelled or snoozed",
  });
  // The Version is checked before the destination, the destination before the selection.
  expect(problem({ expected: 0, to: "", ids: [] })?.message).toBe(
    "--expected-version must be a positive Version",
  );
  expect(problem({ to: "", ids: [] })?.message).toBe(
    "--to <profile> is required",
  );
});

it("counts only moved, copied and previewed Tasks as done", () => {
  const preview: TransferResult = {
    ...moved,
    target_id: null,
    outcome: "dry-run",
  };
  expect(transferReport([preview], true, undefined).failed).toBe(false);
  expect(
    transferReport([moved, { ...moved, outcome: "copied" }], false, undefined)
      .failed,
  ).toBe(false);
  expect(transferReport([moved, rejected], false, undefined).failed).toBe(true);
});

it("prints a row's keys in candidate 15's schema order, whatever order they were built in", () => {
  const shuffled = {
    affected_versions: [],
    removed_dependencies: [],
    details: { external_id: "x", profile_id: "work" },
    message: "m",
    current_version: 3,
    managed_image_bytes: 70,
    managed_image_count: 2,
    occurrence_as_plain_task: true,
    outcome: "external_id_conflict",
    target_id: null,
    source_id: "t",
  } as unknown as TransferResult;
  const printed = JSON.parse(
    printJson(
      TransferPrint,
      transferReport([shuffled], false, undefined).report,
    ),
  );
  expect(Object.keys(printed.results[0])).toEqual([
    "source_id",
    "target_id",
    "outcome",
    "occurrence_as_plain_task",
    "managed_image_count",
    "managed_image_bytes",
    "current_version",
    "message",
    "details",
    "removed_dependencies",
    "affected_versions",
  ]);
  const [bare] = JSON.parse(
    printJson(
      TransferPrint,
      transferReport(
        [{ ...moved, occurrence_as_plain_task: false }],
        false,
        undefined,
      ).report,
    ),
  ).results;
  expect(Object.keys(bare ?? {})).toEqual([
    "source_id",
    "target_id",
    "outcome",
    "occurrence_as_plain_task",
  ]);
});

it("stamps the highest committed position last, and only when something committed", () => {
  const at = { generation: "initial", seq: 25 };
  const stamped = transferReport([moved], false, undefined, at).report;
  expect(Object.keys(stamped)).toEqual([
    "generated_at",
    "dry_run",
    "results",
    "operation_position",
  ]);
  expect(stamped.operation_position).toEqual(at);
  expect(
    Object.keys(
      transferReport([moved, rejected], false, undefined, at).report,
    ).at(-1),
  ).toBe("operation_position");
  expect(
    Object.keys(transferReport([moved], false, undefined).report),
  ).not.toContain("operation_position");
});

it("keeps the highest committed position of a batch", () => {
  const at = (seq: number) => ({ generation: "initial", seq });
  expect(higherPosition(undefined, undefined)).toBeUndefined();
  expect(higherPosition(undefined, at(5))).toEqual(at(5));
  expect(higherPosition(at(5), undefined)).toEqual(at(5));
  expect(higherPosition(at(5), at(9))).toEqual(at(9));
  expect(higherPosition(at(9), at(5))).toEqual(at(9));
  expect(higherPosition(at(7), at(7))).toEqual(at(7));
});

it("rows a refusal with the Version the command sent, never a fresh one", () => {
  expect(sentVersion(undefined, 6)).toBe(6);
  expect(sentVersion(3, 6)).toBe(3);
  expect(sentVersion(1, 6)).toBe(1);
});

it("prints a previewed Task as candidate 15 does, with a Copy's managed images before its removed Dependencies", () => {
  const move: TransferResult = { ...moved, outcome: "dry-run" };
  expect(transferText([move], false)).toBe("source: dry-run -> source\n");
  const copy: TransferResult = {
    source_id: "source",
    target_id: null,
    outcome: "dry-run",
    occurrence_as_plain_task: false,
    managed_image_count: 2,
    managed_image_bytes: 70,
  };
  expect(transferText([copy], false)).toBe(
    "source: dry-run (2 managed images, 70 bytes)\n",
  );
  // Zero is a count, not an absence, and the text follows the Occurrence and Version notes.
  expect(
    transferText(
      [
        {
          ...copy,
          occurrence_as_plain_task: true,
          current_version: 3,
          managed_image_count: 0,
          managed_image_bytes: 0,
        },
      ],
      false,
    ),
  ).toBe(
    "source: dry-run (Occurrence becomes a plain Task) (current Version 3) (0 managed images, 0 bytes)\n",
  );
  const [row] = transferReport([copy], true, undefined).report.results;
  expect(row).toEqual(copy);
  expect(transferReport([copy], true, undefined).report.dry_run).toBe(true);
});

it("rows an accepted Task by what the server answered, and a previewed Copy with no id", () => {
  const answer = (fields: object) => fields as never;
  expect(
    transferredRow("move", false, "source", false, answer({ id: "source" })),
  ).toEqual({
    source_id: "source",
    target_id: "source",
    outcome: "moved",
    occurrence_as_plain_task: false,
  });
  // A real Copy never reports managed images: the Task it made carries them.
  expect(
    transferredRow(
      "copy",
      false,
      "source",
      true,
      answer({ id: "made", managed_image_count: 2, managed_image_bytes: 70 }),
    ),
  ).toEqual({
    source_id: "source",
    target_id: "made",
    outcome: "copied",
    occurrence_as_plain_task: true,
  });
  expect(
    transferredRow(
      "move",
      true,
      "source",
      false,
      answer({
        id: "source",
        removed_dependencies: [edge],
        affected_versions: [],
      }),
    ),
  ).toEqual({
    source_id: "source",
    target_id: "source",
    outcome: "dry-run",
    occurrence_as_plain_task: false,
    removed_dependencies: [edge],
    affected_versions: [],
  });
  expect(
    transferredRow(
      "copy",
      true,
      "source",
      false,
      answer({
        id: "never-written",
        managed_image_count: 2,
        managed_image_bytes: 70,
      }),
    ),
  ).toEqual({
    source_id: "source",
    target_id: null,
    outcome: "dry-run",
    occurrence_as_plain_task: false,
    managed_image_count: 2,
    managed_image_bytes: 70,
  });
});

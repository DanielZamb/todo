import { expect, it } from "@effect/vitest";
import { HttpRefusal, type IntentOutcome } from "@todo/client-core";
import type { AdditionRefusal } from "@todo/contract";
import type { Task } from "./commands.ts";
import {
  attemptedLine,
  conflictMessage,
  dialogTitle,
  failureRole,
  failureView,
  refusalView,
  warningView,
} from "./dependency-presentation.ts";
import { fixtureTask } from "./task-fixture.ts";

// What the Dependency dialog says (candidate 16's recovery text), for each refusal an add can meet, each way a write fails, and
// each warning an added edge carries.
const id = (name: string) => name as Task["id"];
const tasks = [
  fixtureTask({ id: id("launch"), title: "Prepare launch notes" }),
  fixtureTask({ id: id("post"), title: "Publish the launch post" }),
  fixtureTask({ id: id("checklist"), title: "Write the checklist" }),
];
const status = {
  exit_code: 2,
  exit_meaning: "validation or usage",
  generated_at: "2030-01-01T00:00:00.000Z",
};
const advice =
  "This Task depends on 14 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.";
const refusal = (body: object) => body as AdditionRefusal;

it("says a loop, with the Tasks that make it in order", () => {
  expect(
    refusalView(
      refusal({
        ...status,
        code: "dependency_cycle",
        message: "x",
        details: {
          dependent_id: "launch",
          blocker_id: "post",
          path: ["launch", "post", "checklist", "launch"],
        },
      }),
      tasks,
    ),
  ).toEqual({
    kind: "refused",
    message: "This Dependency would create a loop. Choose another Task.",
    witnesses: [
      { id: "launch", title: "Prepare launch notes" },
      { id: "post", title: "Publish the launch post" },
      { id: "checklist", title: "Write the checklist" },
      { id: "launch", title: "Prepare launch notes" },
    ],
    loop: true,
  });
});

it("says a Task cannot depend on itself, and names an unknown Task by its id", () => {
  const view = refusalView(
    refusal({
      ...status,
      code: "dependency_cycle",
      message: "x",
      details: {
        dependent_id: "launch",
        blocker_id: "launch",
        path: ["launch", "ghost"],
      },
    }),
    tasks,
  );
  expect(view.message).toBe(
    "A Task can't depend on itself. Choose another Task.",
  );
  expect(view.witnesses.map(({ title }) => title)).toEqual([
    "Prepare launch notes",
    "ghost",
  ]);
});

it("says the limit and carries the server's advice for too many Dependencies", () => {
  expect(
    refusalView(
      refusal({
        ...status,
        code: "too_many_dependencies",
        message: advice,
        details: { dependent_id: "launch", count: 14, limit: 13 },
      }),
    ),
  ).toEqual({
    kind: "refused",
    message:
      "A Task can have at most 13 direct Dependencies. Choose another Task.",
    advice,
    witnesses: [],
    loop: false,
  });
});

it("names the open Tasks that block a done Task, with their statuses", () => {
  const view = refusalView(
    refusal({
      ...status,
      code: "blocked",
      message: "x",
      details: {
        task_id: "launch",
        blockers: [
          { id: "post", title: "Publish the launch post", status: "open" },
          { id: "checklist", title: "Write the checklist", status: "snoozed" },
        ],
      },
    }),
  );
  expect(view.message).toBe(
    "A done Task can only depend on done or cancelled Tasks. Choose another Task.",
  );
  expect(view.witnesses).toEqual([
    { id: "post", title: "Publish the launch post", status: "open" },
    { id: "checklist", title: "Write the checklist", status: "snoozed" },
  ]);
  expect(view.loop).toBe(false);
});

it("asks for a Task in this Profile when the Profiles differ", () => {
  expect(
    refusalView(
      refusal({
        ...status,
        code: "dependency_profile_mismatch",
        message: "x",
        details: {
          dependent_id: "launch",
          blocker_id: "post",
          profile_id: "work",
        },
      }),
    ),
  ).toEqual({
    kind: "refused",
    message:
      "A Task and its Dependency must be in the same Profile. Choose a Task in this Profile.",
    witnesses: [],
    loop: false,
  });
});

const refused = (
  status: number,
  body: unknown,
): Extract<IntentOutcome, { kind: "refused" }> => ({
  kind: "refused",
  reason: "x",
  current: null,
  refusal: new HttpRefusal(status, body),
});
const plain = (message: string) => ({
  kind: "message",
  message,
  witnesses: [],
  loop: false,
});

it("asks for Reload on a Conflict, whatever the body says", () => {
  expect(failureView(refused(409, {}))).toEqual({
    kind: "conflict",
    message: conflictMessage,
    witnesses: [],
    loop: false,
  });
  expect(conflictMessage).toBe(
    "This Task changed. Reload its Dependencies before trying again.",
  );
});

it("reads a Dependency reason from a 422 body, through the contract", () => {
  const view = failureView(
    refused(422, {
      ...status,
      code: "dependency_profile_mismatch",
      message: "x",
      details: {
        dependent_id: "launch",
        blocker_id: "post",
        profile_id: "work",
      },
    }),
  );
  expect(view.kind).toBe("refused");
  expect(view.message).toContain("same Profile");
});

it.each([
  [401, "Sign in to update Dependencies."],
  [403, "Dependencies are read-only with this access."],
  [404, "Task not found."],
  [400, "Check this Dependency and try again."],
  [422, "Check this Dependency and try again."],
  [500, "Couldn't update Dependencies. Try again."],
])(
  "says what status %s means when the body names no Dependency reason",
  (code, message) => {
    expect(failureView(refused(code, { message: "nothing" }))).toEqual(
      plain(message),
    );
  },
);

// The product's own line only: the server's exit code and its meaning belong in logs and diagnostics, not on a card.
const rawError = /error\s*\d|validation or usage/iu;
it("puts no raw error code or exit meaning in any failure the dialog draws", () => {
  const bodies = [
    {
      code: "dependency_cycle",
      message: "x",
      details: {
        dependent_id: "launch",
        blocker_id: "post",
        path: ["launch", "post", "launch"],
      },
    },
    {
      code: "too_many_dependencies",
      message: advice,
      details: { dependent_id: "launch", count: 14, limit: 13 },
    },
    {
      code: "blocked",
      message: "x",
      details: {
        task_id: "launch",
        blockers: [
          { id: "post", title: "Publish the launch post", status: "open" },
        ],
      },
    },
    {
      code: "dependency_profile_mismatch",
      message: "x",
      details: {
        dependent_id: "launch",
        blocker_id: "post",
        profile_id: "work",
      },
    },
  ];
  const views = [
    ...bodies.map((body) =>
      refusalView(refusal({ ...status, ...body }), tasks),
    ),
    failureView(refused(409, {})),
    failureView(refused(500, { message: "nothing" })),
    failureView({ kind: "failed", error: new Error("x") as never }),
    failureView({ kind: "stale_scope" }),
  ];
  expect(views.map(({ kind }) => kind)).toEqual([
    "refused",
    "refused",
    "refused",
    "refused",
    "conflict",
    "message",
    "message",
    "message",
  ]);
  for (const view of views) expect(JSON.stringify(view)).not.toMatch(rawError);
});

it("says a failed or unknown write in its own words", () => {
  expect(
    failureView({ kind: "failed", error: new Error("x") as never }),
  ).toEqual(plain("Couldn't update Dependencies. Try again."));
  expect(
    failureView({
      kind: "unknown",
      code: "write_outcome_unknown",
      reason: "The write may have happened.",
      recovery: { kind: "history" },
    }),
  ).toEqual(plain("The write may have happened."));
  expect(failureView({ kind: "stale_scope" })).toEqual(
    plain("The authorized scope changed. Check History before trying again."),
  );
});

it("says a warning with the path that already implies a redundant Dependency", () => {
  expect(
    warningView(
      {
        code: "redundant_dependency",
        message: "x",
        dependent_id: id("launch"),
        blocker_id: id("checklist"),
        path: [id("launch"), id("post"), id("checklist")],
      } as never,
      tasks,
    ),
  ).toEqual({
    message:
      "This Dependency is already implied by the path below. The Dependency was kept.",
    path: [
      { id: "launch", title: "Prepare launch notes" },
      { id: "post", title: "Publish the launch post" },
      { id: "checklist", title: "Write the checklist" },
    ],
  });
  expect(
    warningView({
      code: "many_dependencies",
      message: advice,
      dependent_id: id("launch"),
      count: 14,
    } as never),
  ).toEqual({ message: advice, path: [] });
});

it("titles the dialog and the row a refusal is about", () => {
  expect(dialogTitle("Prepare launch notes", "dependsOn")).toBe(
    "Prepare launch notes depends on…",
  );
  expect(dialogTitle("Prepare launch notes", "blocks")).toBe(
    "Prepare launch notes blocks…",
  );
  expect(attemptedLine("add", "Write the checklist")).toBe(
    "Can't add Write the checklist.",
  );
  expect(attemptedLine("remove", "Write the checklist")).toBe(
    "Can't remove Write the checklist.",
  );
});

// A Conflict is caution; a refused or failed write is a rejected outcome, so danger: the card and the row it is about take the same role.
it("gives a Conflict the caution role and every other failure the danger role", () => {
  expect(failureRole("conflict")).toBe("caution");
  expect(failureRole("refused")).toBe("danger");
  expect(failureRole("message")).toBe("danger");
});

import { expect, it } from "@effect/vitest";
import { OperationCleanupFailure } from "../src/cleanup-error.mjs";
import { runScenario } from "../src/index.ts";
import { ScratchCleanupRefused } from "../src/scratch.ts";
import { resultDetail } from "./result-detail.ts";

// P1 b681d7f9. A teardown or session failure names the process group and the scratch root a cleanup could not
// release, with the counts the census last read, so the failure says what to look at without a second run.

const group = 72_154;
const root = "/private/var/folders/xx/T/todo-m48-AzspwU";
const refusal = Object.assign(
  new Error(
    `EPERM signaling group ${group} with 0; census states: ?Es; 1 remaining (1 exiting), 0 unreaped; the exiting members did not leave within 1000 ms`,
    {
      cause: Object.assign(new Error("kill() failed: EPERM"), {
        code: "EPERM",
      }),
    },
  ),
  {
    code: "EPERM",
    pgid: group,
    members: { remaining: 1, unreaped: 0, exiting: 1, states: ["?Es"] },
  },
);
const scenario = {
  id: "teardown-detail",
  steps: [
    {
      id: "only",
      surface: "http" as const,
      input: {},
      expect: [{ path: "/ok", value: true }],
    },
  ],
  normalize: [],
};
const run = (withSession: () => Promise<unknown>) =>
  runScenario(scenario, {
    drivers: { http: async () => ({ ok: true }) },
    withSession: (async (use: (session: object) => Promise<unknown>) => {
      await use({});
      return withSession();
    }) as never,
  });

it("names the group and the root a teardown could not release, with the census it read", async () => {
  const result = await run(async () => {
    throw new ScratchCleanupRefused(
      `Preserved scratch root ${root}: ${refusal.message}`,
      { cause: refusal },
    );
  });
  expect(result, resultDetail(result)).toMatchObject({
    kind: "failed",
    failure: {
      kind: "teardown",
      groups: [{ pgid: group, remaining: 1, unreaped: 0, states: ["?Es"] }],
      roots: [root],
    },
  });
});

it("finds the group and the root inside an operation failure and an aggregate", async () => {
  const result = await run(async () => {
    throw new OperationCleanupFailure(
      new Error("the operation"),
      new AggregateError(
        [
          new ScratchCleanupRefused(`Preserved scratch root ${root}: kept`),
          refusal,
        ],
        "Multiple cleanup failures",
      ),
    );
  });
  expect(result, resultDetail(result)).toMatchObject({
    kind: "failed",
    failure: {
      kind: "teardown",
      groups: [{ pgid: group, remaining: 1, unreaped: 0, states: ["?Es"] }],
      roots: [root],
    },
  });
});

it("names them in a session failure too, when the Scenario never ran", async () => {
  const result = await runScenario(scenario, {
    drivers: { http: async () => ({ ok: true }) },
    withSession: (async () => {
      throw new ScratchCleanupRefused(
        `Preserved scratch root ${root}: ${refusal.message}`,
        { cause: refusal },
      );
    }) as never,
  });
  expect(result, resultDetail(result)).toMatchObject({
    kind: "failed",
    failure: {
      kind: "session",
      groups: [{ pgid: group, remaining: 1, unreaped: 0, states: ["?Es"] }],
      roots: [root],
    },
  });
});

it("adds nothing to a failure that names neither a group nor a root", async () => {
  const result = await run(async () => {
    throw new Error("fixture teardown refused");
  });
  expect(result.kind).toBe("failed");
  if (result.kind !== "failed") throw new Error("expected a failure");
  expect(result.failure).toEqual({
    kind: "teardown",
    message: "fixture teardown refused",
  });
});

it("says what the Scenario said of itself, and that a passing one passed", async () => {
  const failed = await run(async () => {
    throw new Error("fixture teardown refused");
  });
  expect(resultDetail(failed)).toBe(
    `The Scenario failed: ${JSON.stringify(
      { kind: "teardown", message: "fixture teardown refused" },
      null,
      2,
    )}`,
  );
  const passed = await runScenario(scenario, {
    drivers: { http: async () => ({ ok: true }) },
    withSession: (async (use: (session: object) => Promise<unknown>) =>
      use({})) as never,
  });
  expect(resultDetail(passed)).toBe("The Scenario passed.");
});

import { expect, it } from "@effect/vitest";
import { runOracle } from "../src/oracle.ts";
import { m63Equality } from "../src/oracle-m63.ts";
import { decodeScenario, type ScenarioStep } from "../src/scenario.ts";

// A Restore's report states the new generation twice: at `operation_position.generation` and at `generation`.
// The Scenario captures the first and ties the second to it, so a build that states two different ones is a
// failure of that build's own run, not two unrelated placeholders that each pass.
const scenario = decodeScenario({
  id: "http-m65-delete",
  boundary: "A Restore report states its generation twice.",
  steps: [
    {
      id: "snap-create-existing",
      surface: "http",
      input: {
        kind: "request",
        method: "POST",
        segments: ["snapshots"],
        bearer: "owner",
        json: { reason: "m63-existing" },
      },
      expect: [{ path: "/status", value: 200 }],
      capture: ["/body/id"],
    },
    {
      id: "dl-restore-apply",
      surface: "http",
      input: {
        kind: "request",
        method: "POST",
        segments: ["snapshots", null, "restore"],
        bearer: "owner",
        json: { dry_run: false },
      },
      bindings: [
        {
          inputPath: "/segments/1",
          step: "snap-create-existing",
          path: "/body/id",
        },
      ],
      expect: [{ path: "/status", value: 200 }],
      capture: ["/body/operation_position/generation"],
      equalsCapture: [
        {
          path: "/body/generation",
          from: "/body/operation_position/generation",
        },
      ],
    },
  ],
  normalize: [],
  differences: [],
});

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const made = (snapshot: string) => ({
  status: 200,
  contentType: "application/json",
  headers: {},
  body: { id: snapshot },
});
const restored = (stated: string, repeated: string) => ({
  status: 200,
  contentType: "application/json",
  headers: {},
  body: {
    operation_position: { generation: stated, seq: 27 },
    generation: repeated,
  },
});

function build(role: string, observations: readonly object[]) {
  let index = 0;
  const driver = async () => structuredClone(observations[index++]) as never;
  return {
    identity: { kind: "fixture" as const, source: role },
    drivers: { http: driver },
    withSession: async <A>(
      use: (session: { m63: { root: string } }) => Promise<A>,
    ) => use({ m63: { root: "/not-a-session-root" } }),
  };
}

it("matches builds whose reports state one generation twice, each its own", async () => {
  const result = await runOracle(scenario, {
    candidate: build("candidate", [made(id(1)), restored(id(10), id(10))]),
    rewrite: build("rewrite", [made(id(2)), restored(id(20), id(20))]),
  });
  expect(result.kind).toBe("matched");
  expect(result.unwitnessed).toHaveLength(0);
});

it("fails the build whose report states two different generations, and a build that repeats none is not matched either", async () => {
  const split = await runOracle(scenario, {
    candidate: build("candidate", [made(id(1)), restored(id(10), id(10))]),
    rewrite: build("rewrite", [made(id(2)), restored(id(20), id(21))]),
  });
  expect(split.kind).not.toBe("matched");
  expect(split.rewrite.result.kind).toBe("failed");
  expect(split.rewrite.result).toMatchObject({
    failure: { kind: "assertion", step: "dl-restore-apply" },
  });
  expect(split.candidate.result.kind).toBe("passed");
  // The candidate's report is the one that splits: its own run fails, the rewrite's passes.
  const other = await runOracle(scenario, {
    candidate: build("candidate", [made(id(1)), restored(id(10), id(11))]),
    rewrite: build("rewrite", [made(id(2)), restored(id(20), id(20))]),
  });
  expect(other.kind).not.toBe("matched");
  expect(other.candidate.result.kind).toBe("failed");
});

it("accepts the tie only between the two generation leaves of a Restore, and only as a pair of one kind", () => {
  const step = scenario.steps.find(
    ({ id: name }) => name === "dl-restore-apply",
  );
  if (step === undefined) throw new Error("dl-restore-apply");
  expect(
    m63Equality(
      step,
      "/body/generation",
      "/body/operation_position/generation",
    ),
  ).toBe(true);
  // A generation is not the Snapshot's own digest, whose kind differs, and a leaf is not tied to itself.
  expect(
    m63Equality(step, "/body/generation", "/body/safety_snapshot/sha256"),
  ).toBe(false);
  expect(m63Equality(step, "/body/generation", "/body/generation")).toBe(false);
  // Another plan's step has no generation to tie.
  expect(
    m63Equality(
      scenario.steps[0] as ScenarioStep,
      "/body/generation",
      "/body/operation_position/generation",
    ),
  ).toBe(false);
});

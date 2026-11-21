import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { witnessSpecProblem } from "../ledger/witness-specs.ts";
import { loadScenario, type OracleBuild, runOracle } from "../src/index.ts";
import { oracleRules } from "../src/oracle-rules.ts";
import {
  isCaptureEquality,
  registeredCapture,
  registeredNormalization,
} from "../src/oracle-volatility.ts";
import { JsonPointer } from "../src/scenario-pointer.ts";

const plan = await loadScenario(
  new URL("../scenarios/m52-cli-legacy-search.json", import.meta.url),
);
const clock = "/output/value/generated_at";
const pointer = Schema.decodeUnknownSync(JsonPointer);
const first = "2026-11-21T10:00:00Z";
const second = "2026-11-21T10:01:00Z";

function receipt(generatedAt: string, add: boolean): OracleBuild<object> {
  const task = { created_at: first, updated_at: first };
  return {
    identity: { kind: "fixture", source: "CLI search fixture reply" },
    withSession: (use) => use({}),
    drivers: {
      cli: async () => ({
        exitCode: 0,
        output: {
          value: {
            generated_at: generatedAt,
            ...(add ? { task } : { tasks: [task] }),
          },
        },
      }),
    },
  };
}

it("admits only the four observed JSON commands and their successful receipt clocks", () => {
  expect(oracleRules(plan).witnesses).toHaveLength(15);
  for (const step of plan.steps) {
    const normal = (s: typeof step, path = clock, scenario = plan.id) =>
      registeredNormalization(s, path, scenario);
    expect(normal(step)?.accepts(first)).toBe(true);
    expect(normal(step)?.accepts("2026-02-30T12:00:00Z")).toBe(false);
    expect(normal(step, clock, "unrelated")).toBeUndefined();
    const argv = Schema.decodeUnknownSync(
      Schema.Struct({ argv: Schema.Array(Schema.String) }),
    )(step.input).argv;
    for (const input of [
      { argv, output: "bytes" },
      { argv: [...argv, "--help"], output: "json" },
    ])
      expect(normal({ ...step, input })).toBeUndefined();
    expect(
      normal({ ...step, expect: [{ path: pointer("/exitCode"), value: 2 }] }),
    ).toBeUndefined();
    expect(normal({ ...step, surface: "http" })).toBeUndefined();
    expect(
      normal({ ...step, input: { argv: ["list", "--help"], output: "json" } }),
    ).toBeUndefined();
    expect(
      normal({
        ...step,
        bindings: [
          {
            inputPath: pointer("/argv/1"),
            step: "earlier",
            path: pointer("/value"),
          },
        ],
      }),
    ).toBeUndefined();
    expect(normal(step, "/output/value/tasks/0/title")).toBeUndefined();
    const added = step.id.startsWith("add-");
    expect(
      registeredCapture(plan.id, step, "/output/value/task/id")?.("sample id"),
    ).toBe(added ? true : undefined);
    expect(
      registeredCapture(
        plan.id,
        step,
        "/output/value/task/created_at",
      )?.(first),
    ).toBe(added ? true : undefined);
    expect(
      registeredCapture(plan.id, step, "/output/value/tasks/0/id"),
    ).toBeUndefined();
    expect(
      Boolean(
        isCaptureEquality(
          plan.id,
          step,
          "/output/value/task/updated_at",
          "/output/value/task/created_at",
        ),
      ),
    ).toBe(added);
  }
});

it.each(["add-later", "add-first", "unicode", "legacy"])(
  "compares identical Tasks printed by %s at different CLI receipt times",
  async (id) => {
    const step = plan.steps.find((value) => value.id === id);
    if (!step) throw new Error(id);
    const command = {
      id: plan.id,
      steps: [
        {
          id,
          surface: step.surface,
          input: step.input,
          expect: [{ path: "/exitCode", value: 0 }],
        },
      ],
      normalize: [{ step: id, path: clock }],
    };
    const compare = (left: string, right: string) =>
      runOracle(command, {
        candidate: receipt(left, id.startsWith("add-")),
        rewrite: receipt(right, id.startsWith("add-")),
      });
    const good = await compare(first, second);
    expect(good.kind).toBe("matched");
    expect(good.differences.map(({ kind, path }) => [kind, path])).toEqual([
      ["normalization", clock],
    ]);
    expect((await compare("bad", "bad")).kind).toBe("incomplete");
  },
);

it("restricts the List Version ruling to the two observed JSON result rows", () => {
  const list = plan.steps.find(({ id }) => id === "unicode");
  const version = plan.differences?.find(
    ({ step, path }) =>
      step === "unicode" && path === "/output/value/tasks/1/version",
  );
  if (!list || !version) throw new Error("Missing second List Task");
  expect(witnessSpecProblem(list, version)).toBeUndefined();
  for (const path of [
    "/output/value/tasks/2/version",
    "/output/value/task/version",
    "/output/value/tasks/1/title",
  ])
    expect(witnessSpecProblem(list, { ...version, path: pointer(path) })).toBe(
      "witness is outside the Ledger operation or pointer",
    );
  for (const input of [
    { argv: ["show"], output: "json" },
    { argv: ["list"], output: "bytes" },
  ])
    expect(witnessSpecProblem({ ...list, input }, version)).toBe(
      "witness is outside the Ledger operation or pointer",
    );
});

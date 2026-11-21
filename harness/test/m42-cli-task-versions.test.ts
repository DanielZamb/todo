import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { loadScenario, type OracleBuild, runOracle } from "../src/index.ts";
import { oracleRules } from "../src/oracle-rules.ts";
import {
  isCaptureEquality,
  registeredCapture,
  registeredNormalization,
} from "../src/oracle-volatility.ts";
import type { ScenarioStep } from "../src/scenario.ts";
import { JsonPointer } from "../src/scenario-pointer.ts";

const scenario = await loadScenario(
  new URL("../scenarios/m4-2-cli-task-versions.json", import.meta.url),
);
const clock = "/output/value/generated_at";
const task = "/output/value/task";
const pointer = Schema.decodeUnknownSync(JsonPointer);
const readCli = Schema.decodeUnknownSync(
  Schema.Struct({ argv: Schema.Array(Schema.NullOr(Schema.String)) }),
);
function step(id: string) {
  const result = scenario.steps.find((entry) => entry.id === id);
  if (!result) throw new Error(id);
  return result;
}

it("registers each receipt clock only for its command, output and literal exit", () => {
  expect(oracleRules(scenario).witnesses).toHaveLength(12);
  for (const step of scenario.steps) {
    const registered = registeredNormalization(step, clock);
    expect(registered?.accepts("2024-02-29T01:02:03.456Z")).toBe(true);
    expect(registered?.accepts("2025-02-29T01:02:03Z")).toBe(false);
    expect(registeredNormalization(step, `${task}/title`)).toBeUndefined();
    expect(registeredNormalization(step, `${task}/version`)).toBeUndefined();
    expect(
      registeredNormalization({ ...step, surface: "sse" }, clock),
    ).toBeUndefined();
    expect(
      registeredNormalization({ ...step, expect: [] }, clock),
    ).toBeUndefined();
  }
  const edit = step("edit");
  expect(
    registeredNormalization(
      {
        ...edit,
        bindings: [
          {
            inputPath: pointer("/argv/0"),
            step: "add",
            path: pointer(`${task}/id`),
          },
        ],
      },
      clock,
    ),
  ).toBeUndefined();
  expect(
    registeredNormalization(
      { ...step("add"), bindings: edit.bindings ?? [] },
      clock,
    ),
  ).toBeUndefined();
  for (const input of [
    {
      output: "bytes",
      argv: ["add", "title", "--profile", "work", "--format", "json"],
    },
    {
      output: "json",
      argv: [
        "edit",
        "id",
        "--title",
        "new",
        "--expected-version",
        "0",
        "--profile",
        "work",
        "--format",
        "json",
      ],
    },
    {
      output: "json",
      argv: [
        "edit",
        "id",
        "--title",
        "new",
        "--anything",
        "1",
        "--profile",
        "work",
        "--format",
        "json",
      ],
    },
    { output: "json", argv: ["list", "--profile", "work", "--format", "json"] },
  ])
    expect(registeredNormalization({ ...edit, input }, clock)).toBeUndefined();
  const conflict = step("stale-edit");
  expect(
    registeredNormalization(
      {
        ...conflict,
        expect: conflict.expect.filter((e) => e.path !== "/output/value/code"),
      },
      clock,
    ),
  ).toBeUndefined();
});

it("binds only the Add ID and creation time and the committed Edit and Done times", () => {
  const allowed = (s: ScenarioStep, key: string) =>
    registeredCapture(scenario.id, s, `${task}/${key}`);
  expect(allowed(step("add"), "id")?.("")).toBe(false);
  expect(allowed(step("add"), "created_at")?.("bad")).toBe(false);
  expect(allowed(step("edit"), "created_at")).toBeUndefined();
  expect(allowed(step("edit"), "updated_at")?.(123)).toBe(false);
  expect(allowed(step("done"), "updated_at")?.("bad")).toBe(false);
  expect(allowed(step("stale-edit"), "updated_at")).toBeUndefined();
  expect(allowed(step("add"), "title")).toBeUndefined();
  expect(allowed(step("done"), "version")).toBeUndefined();
  expect(
    isCaptureEquality(
      scenario.id,
      step("add"),
      `${task}/updated_at`,
      `${task}/created_at`,
    ),
  ).toBe(true);
  expect(
    isCaptureEquality(
      scenario.id,
      step("done"),
      `${task}/completed_at`,
      `${task}/updated_at`,
    ),
  ).toBe(true);
  expect(
    isCaptureEquality(
      scenario.id,
      step("edit"),
      `${task}/completed_at`,
      `${task}/updated_at`,
    ),
  ).toBe(false);
});

function fixture(observed: Schema.Json): OracleBuild<object> {
  return {
    identity: { kind: "fixture", source: "CLI result" },
    withSession: (use) => use({}),
    drivers: { cli: async () => observed },
  };
}
const done = {
  id: "done",
  surface: "cli",
  input: {
    output: "json",
    argv: [
      "done",
      "id",
      "--expected-version",
      "2",
      "--profile",
      "work",
      "--format",
      "json",
    ],
  },
  expect: [{ path: "/exitCode", value: 0 }],
  capture: [`${task}/updated_at`],
  equalsCapture: [{ path: `${task}/completed_at`, from: `${task}/updated_at` }],
};
const receipt = (
  instant: string,
  completed_at = instant,
  generated_at = "2026-06-01T01:01:01Z",
) => ({
  exitCode: 0,
  output: {
    kind: "json",
    value: { task: { completed_at, updated_at: instant }, generated_at },
  },
});
const plan = {
  id: "done-clock",
  steps: [done],
  normalize: [{ step: "done", path: clock }],
};
const first = "2026-06-01T00:00:00Z",
  second = "2026-06-01T00:00:01Z";
it("compares a completion to its validated update even though completed_at sorts first", async () => {
  const result = await runOracle(plan, {
    candidate: fixture(receipt(first)),
    rewrite: fixture(receipt(second)),
  });
  expect(result.kind).toBe("matched");
  expect(result.differences.map(({ path, kind }) => [path, kind])).toEqual([
    [`${task}/completed_at`, "binding"],
    [`${task}/updated_at`, "capture"],
  ]);
  const wrong = await runOracle(plan, {
    candidate: fixture(receipt(first)),
    rewrite: fixture(receipt(second, first)),
  });
  expect(wrong.kind).toBe("incomplete");
});

it("refuses malformed clocks on either side even when both values are equal", async () => {
  for (const other of ["bad", "2001-02-31T00:00:00Z"]) {
    const result = await runOracle(plan, {
      candidate: fixture(receipt(first, first, "bad")),
      rewrite: fixture(receipt(second, second, other)),
    });
    expect(result.kind).toBe("incomplete");
    expect(
      result.candidate.result.kind === "failed" &&
        result.candidate.result.failure.kind,
    ).toBe("normalization");
  }
});

it.each(["add", "edit", "stale-edit", "done"])(
  "cannot recover %s's independent response clock from the Task",
  async (id) => {
    const src = step(id);
    const a = {
      id,
      surface: "cli",
      input: {
        output: "json",
        argv: readCli(src.input).argv.map((value) => value ?? "id"),
      },
      expect: src.expect.filter(
        (e) => e.path === "/exitCode" || e.path === "/output/value/code",
      ),
    };
    const run = (time: string) =>
      fixture({
        exitCode: id === "stale-edit" ? 4 : 0,
        output: {
          value: {
            ...(id === "stale-edit" ? { code: "occ_conflict" } : {}),
            task: { updated_at: first },
            generated_at: time,
          },
        },
      });
    const result = await runOracle(
      {
        id: "unbound-clock",
        steps: [a],
        normalize: [{ step: id, path: clock }],
      },
      { candidate: run(first), rewrite: run(second) },
    );
    expect(result.kind).toBe("matched");
    expect(result.differences.map((d) => [d.kind, d.path])).toEqual([
      ["normalization", clock],
    ]);
  },
);

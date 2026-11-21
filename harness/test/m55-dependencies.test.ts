import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { witnessSpecProblem } from "../ledger/witness-specs.ts";
import { loadScenario, type OracleBuild, runOracle } from "../src/index.ts";
import { oracleRules } from "../src/oracle-rules.ts";
import {
  isCaptureEquality,
  isSequenceBinding,
  registeredCapture,
  registeredNormalization,
} from "../src/oracle-volatility.ts";
import { JsonPointer } from "../src/scenario-pointer.ts";
import { taskBindings } from "../src/scenario-task-bindings.ts";

const data = await loadScenario(
  new URL("../scenarios/http-m55-dependencies.json", import.meta.url),
);
const id = data.id;
const clock = "/body/generated_at";
const seq = "/body/operation_position/seq";
const pointer = Schema.decodeUnknownSync(JsonPointer);
function step(name: string) {
  const found = data.steps.find((s) => s.id === name);
  if (!found) throw new Error(name);
  return found;
}
const preview = step("preview");
const apply = step("mixed-batch");
const added = step("added");

it("accounts for the 26 response headers, twelve live Tasks and each clock use", () => {
  const rules = oracleRules(data);
  expect(data.steps).toHaveLength(26);
  expect(
    rules.witnesses.filter((w) => w.row === "http.header.contract-major"),
  ).toHaveLength(26);
  expect(rules.witnesses).toHaveLength(62);
  expect(data.normalize).toHaveLength(21);
  expect(data.steps.flatMap((s) => s.capture ?? [])).toHaveLength(10);
  expect(data.steps.flatMap((s) => s.equalsCapture ?? [])).toHaveLength(4);
  const bindings = data.steps.flatMap((s) =>
    s.expect.flatMap((e) => ("value" in e ? (e.bindings ?? []) : [])),
  );
  expect(bindings.filter((b) => b.seqOffset !== undefined)).toHaveLength(11);
  expect(bindings.filter((b) => b.path.endsWith("/generated_at"))).toHaveLength(
    6,
  );
  for (const role of ["candidate", "rewrite"] as const)
    taskBindings(data, role);
});

it("allows an independent item clock only on its batch, result branch and pointer", () => {
  const path = "/body/results/2/error/generated_at";
  const registered = registeredNormalization(preview, path, id);
  expect(registered?.accepts("2024-02-29T03:04:05.125Z")).toBe(true);
  expect(registered?.accepts("2025-02-29T03:04:05Z")).toBe(false);
  expect(registered?.reason).toContain("command clock");
  for (const s of [
    { ...preview, id: "elsewhere" },
    { ...preview, surface: "cli" as const },
    {
      ...preview,
      input: {
        kind: "request",
        method: "GET",
        segments: ["profiles", "default", "dependencies", "batch"],
      },
    },
    { ...preview, input: added.input },
    { ...preview, expect: preview.expect.filter((e) => e.path !== "/status") },
    {
      ...preview,
      expect: preview.expect.filter((e) => e.path !== "/body/dry_run"),
    },
    {
      ...preview,
      expect: preview.expect.filter(
        (e) => e.path !== "/body/results/2/error/code",
      ),
    },
  ]) {
    expect(registeredNormalization(s, path, id)).toBeUndefined();
  }
  expect(
    registeredNormalization(preview, path, "another-scenario"),
  ).toBeUndefined();
  expect(
    registeredNormalization(preview, "/body/results/2/result/generated_at", id),
  ).toBeUndefined();
  expect(registeredNormalization(preview, clock, id)).toBeUndefined();
  expect(registeredNormalization(added, clock, id)).toBeUndefined();
  expect(registeredCapture(id, preview, path)).toBeUndefined();
  expect(
    registeredCapture(id, apply, "/body/results/0/result/generated_at")?.(2),
  ).toBe(false);
  expect(registeredCapture(id, added, seq)?.(13)).toBe(true);
  expect(registeredCapture(id, added, seq)?.(1.5)).toBe(false);
});

it("uses the batch time for the stale Version and absent-Profile runtime refusals", () => {
  for (const [s, index] of [
    [preview, 3],
    [apply, 3],
    [step("unknown-profile-batch"), 0],
    [step("unknown-profile-preview"), 0],
  ] as const) {
    const nested = `/body/results/${index}/error/generated_at`;
    expect(isCaptureEquality(id, s, nested, clock)).toBe(true);
    expect(
      isCaptureEquality(id, { ...s, capture: [] }, nested, clock),
    ).toBeFalsy();
    expect(isCaptureEquality(id, s, nested, "/body/updated_at")).toBeFalsy();
  }
  expect(
    isCaptureEquality(id, preview, "/body/results/2/error/generated_at", clock),
  ).toBeFalsy();
  expect(
    isCaptureEquality(id, apply, "/body/results/1/result/generated_at", clock),
  ).toBeFalsy();
});

it("binds only the recorded sequence offsets to the first committed add", () => {
  const target = "/body/results/0/result/seq";
  expect(isSequenceBinding(id, added, seq, preview, target, 3)).toBe(true);
  expect(isSequenceBinding(id, added, seq, apply, seq, 7)).toBe(true);
  expect(isSequenceBinding(id, added, seq, preview, seq, 7)).toBe(false);
  expect(isSequenceBinding(id, added, seq, preview, target, 4)).toBe(false);
  expect(
    isSequenceBinding(id, added, seq, preview, "/body/results/1/result/seq", 3),
  ).toBe(false);
  expect(isSequenceBinding(id, added, "/body/seq", preview, target, 3)).toBe(
    false,
  );
  expect(isSequenceBinding(id, added, clock, preview, target, 3)).toBe(false);
  expect(
    isSequenceBinding(id, { ...added, capture: [] }, seq, preview, target, 3),
  ).toBe(false);
  expect(
    isSequenceBinding(
      id,
      { ...added, id: "other-add" },
      seq,
      preview,
      target,
      3,
    ),
  ).toBe(false);
  expect(
    isSequenceBinding(
      id,
      { ...added, input: apply.input },
      seq,
      preview,
      target,
      3,
    ),
  ).toBe(false);
});

it("keeps graph and Conflict Version citations at their respective live Task paths", () => {
  const graph = step("dag-graph");
  const path = "/body/nodes/2/task/version";
  const graphVersion = data.differences?.find(
    (w) => w.step === graph.id && w.path === path,
  );
  const conflict = step("cycle-stale");
  const latest = data.differences?.find(
    (w) => w.step === conflict.id && w.path === "/body/latest/version",
  );
  if (!graphVersion || !latest) throw new Error("Missing Version witness");
  expect(witnessSpecProblem(graph, graphVersion)).toBeUndefined();
  expect(witnessSpecProblem(conflict, latest)).toBeUndefined();
  expect(witnessSpecProblem(conflict, graphVersion)).toMatch(/outside/);
  expect(witnessSpecProblem(graph, latest)).toMatch(/outside/);
  expect(
    witnessSpecProblem(graph, {
      ...graphVersion,
      path: pointer("/body/nodes/3/task/version"),
    }),
  ).toMatch(/outside/);
});

function graphResult(time: string): OracleBuild<object> {
  return {
    identity: { kind: "fixture", source: "single graph reader" },
    withSession: (use) => use({}),
    drivers: {
      http: async () => ({
        status: 200,
        body: { shape: "single", generated_at: time },
      }),
    },
  };
}

it("compares independent graph times and rejects an impossible date even when the two builds agree", async () => {
  const graph = step("single-graph");
  const plan = {
    id,
    steps: [
      {
        ...graph,
        expect: graph.expect.filter(
          (e) => e.path === "/status" || e.path === "/body/shape",
        ),
      },
    ],
    normalize: [{ step: graph.id, path: clock }],
  };
  const other = "2026-06-02T02:00:00Z";
  const match = await runOracle(plan, {
    candidate: graphResult("2026-06-01T00:00:00Z"),
    rewrite: graphResult(other),
  });
  expect(match.kind).toBe("matched");
  expect(match.differences.map((d) => d.kind)).toEqual(["normalization"]);
  for (const right of ["2026-02-30T00:00:00Z", other]) {
    const invalid = await runOracle(plan, {
      candidate: graphResult("2026-02-30T00:00:00Z"),
      rewrite: graphResult(right),
    });
    expect(invalid.kind).toBe("incomplete");
    expect(
      invalid.candidate.result.kind === "failed" &&
        invalid.candidate.result.failure.kind,
    ).toBe("normalization");
  }
});

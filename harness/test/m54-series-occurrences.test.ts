import { expect, it } from "@effect/vitest";
import { witnessSpecProblem } from "../ledger/witness-specs.ts";
import { oracleRules } from "../src/oracle-rules.ts";
import {
  isCaptureEquality,
  isSequenceBinding,
  registeredCapture,
} from "../src/oracle-volatility.ts";
import {
  decodeScenario,
  loadScenario,
  type ScenarioStep,
} from "../src/scenario.ts";
import { JsonPointer } from "../src/scenario-pointer.ts";
import { taskBindings } from "../src/scenario-task-bindings.ts";

const data = await loadScenario(
  new URL("../scenarios/http-m54-series-occurrences.json", import.meta.url),
);
function step(id: string) {
  const match = data.steps.find((entry) => entry.id === id);
  if (!match) throw new Error(id);
  return match;
}
const create = step("create-series");
const edit = step("edit-series");
const skip = step("skip-occurrence");
const list = step("list-open");
const seq = "/body/operation_position/seq";
const samples = {
  uuid: "3f568d92-3dbf-4def-9406-54e27d8ee612",
  instant: "2026-10-26T17:35:00Z",
};

it("validates the nine first observations at their exact 200 response leaves", () => {
  expect(oracleRules(data).witnesses).toHaveLength(28);
  expect(data.normalize).toEqual([]);
  const inputs = data.steps.flatMap((target) =>
    (target.capture ?? []).map((path) => ({ target, path })),
  );
  expect(inputs).toHaveLength(9);
  for (const { target, path } of inputs) {
    const accept = registeredCapture(data.id, target, path);
    const sample =
      path === seq ? 4 : path.endsWith("_at") ? samples.instant : samples.uuid;
    expect(accept?.(sample)).toBe(true);
    expect(accept?.(path === seq ? 0 : "malformed")).toBe(false);
    expect(
      registeredCapture(data.id, { ...target, id: "other" }, path),
    ).toBeUndefined();
    expect(
      registeredCapture(data.id, { ...target, expect: [] }, path),
    ).toBeUndefined();
  }
  expect(
    registeredCapture(data.id, create, "/body/occurrence/date"),
  ).toBeUndefined();
  expect(registeredCapture(data.id, list, "/body/1/id")).toBeUndefined();
  expect(
    registeredCapture("another-scenario", skip, "/body/updated_at"),
  ).toBeUndefined();
});

it("binds only the recorded Create equality and the two exact sequence offsets", () => {
  expect(
    isCaptureEquality(data.id, create, "/body/updated_at", "/body/created_at"),
  ).toBe(true);
  expect(
    isCaptureEquality(data.id, edit, "/body/updated_at", "/body/created_at"),
  ).toBe(false);
  for (const [target, offset] of [
    [edit, 1],
    [skip, 2],
  ] as const) {
    expect(isSequenceBinding(data.id, create, seq, target, seq, offset)).toBe(
      true,
    );
    expect(
      isSequenceBinding(data.id, create, seq, target, seq, offset + 1),
    ).toBe(false);
    expect(isSequenceBinding(data.id, edit, seq, target, seq, offset)).toBe(
      false,
    );
  }
});

it("selects each build's Version from the earlier operation on the same Task", () => {
  for (const role of ["rewrite", "candidate"] as const) {
    const versions = taskBindings(data, role);
    expect([...versions.values()].map((source) => source.path)).toEqual(
      Array(2).fill(
        role === "candidate" ? "/body/row_version" : "/body/version",
      ),
    );
    expect(() =>
      taskBindings(
        decodeScenario({
          ...data,
          steps: data.steps.map((s) =>
            s !== skip
              ? s
              : {
                  ...s,
                  bindings: s.bindings?.map((b) =>
                    b.inputPath === "/segments/3"
                      ? { ...b, path: "/body/occurrence/id" }
                      : b,
                  ),
                },
          ),
        }),
        role,
      ),
    ).toThrow(/Version binding/);
  }
  expect(() =>
    taskBindings(
      decodeScenario({
        ...data,
        differences: data.differences?.filter(
          (w) => w.step !== create.id || w.path !== "/body/entity_version",
        ),
      }),
      "rewrite",
    ),
  ).toThrow(/complete literal Version/);
});

it("restricts the List Version witness to item zero on the open Task List", () => {
  const witness = data.differences?.find(
    (d) => d.step === list.id && d.path === "/body/0/version",
  );
  if (!witness) throw new Error("Missing open List Version");
  const wrong = (input: ScenarioStep["input"]) => ({ ...list, input });
  const route = {
    kind: "request",
    method: "GET",
    segments: ["profiles", "m54-series", "tasks"],
  };
  expect(witnessSpecProblem(list, witness)).toBeUndefined();
  for (const query of [
    {},
    { status: "closed" },
    { status: "open", project: "elsewhere" },
  ]) {
    expect(witnessSpecProblem(wrong({ ...route, query }), witness)).toMatch(
      /outside/,
    );
  }
  expect(witnessSpecProblem(step("show-next"), witness)).toMatch(/outside/);
  expect(
    witnessSpecProblem(list, {
      ...witness,
      path: JsonPointer.make("/body/1/version"),
    }),
  ).toMatch(/outside/);
});

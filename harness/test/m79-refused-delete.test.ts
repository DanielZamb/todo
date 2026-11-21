import { expect, it } from "@effect/vitest";
import {
  observedTaskVersion,
  taskVersionSource,
} from "../ledger/witness-specs.ts";
import { loadScenario } from "../src/index.ts";
import { oracleRules } from "../src/oracle-rules.ts";
import {
  isCaptureEquality,
  isSequenceBinding,
  registeredCapture,
} from "../src/oracle-volatility.ts";
import type { ScenarioStep } from "../src/scenario.ts";
import { taskBindings } from "../src/scenario-task-bindings.ts";

const scenario = await loadScenario(
  new URL("../scenarios/m7-9-refused-delete.json", import.meta.url),
);
const { id } = scenario;
const generated = "/body/generated_at";
const seq = "/body/operation_position/seq";
const occurred = "/body/4/event/occurred_at";
const received = "/body/4/event/violations/0/received/occurred_at";
function step(name: string) {
  const found = scenario.steps.find((s) => s.id === name);
  if (!found) throw new Error(`Missing Scenario step ${name}`);
  return found;
}
function changeExpected(s: ScenarioStep, path: string, value: number | string) {
  return {
    ...s,
    expect: s.expect.map((e) =>
      e.path === path ? { path: e.path, value } : e,
    ),
  };
}
const refused = step("delete-unapproved");
const history = step("history");
const first = step("create-blocker");
const second = step("create-dependent");
const edit = step("edit-blocker");

it("admits all nine reviewed operations with typed captures and no normalization", () => {
  expect(scenario.steps).toHaveLength(9);
  expect(scenario.normalize).toEqual([]);
  expect(() => oracleRules(scenario)).not.toThrow();
  for (const side of ["candidate", "rewrite"] as const)
    expect(() => taskBindings(scenario, side)).not.toThrow();
});

it("requires a valid UTC instant in the first has_dependencies receipt", () => {
  const accepts = registeredCapture(id, refused, generated);
  expect(accepts?.("2025-02-28T16:20:31.123Z")).toBe(true);
  expect(accepts?.("2025-02-30T16:20:31.123Z")).toBe(false);
  expect(accepts?.(null)).toBe(false);
});

it.each([
  ["scenario", "another-delete", refused, generated],
  ["step", id, { ...refused, id: "other-refusal" }, generated],
  ["operation", id, { ...refused, input: edit.input }, generated],
  ["status", id, changeExpected(refused, "/status", 409), generated],
  ["code", id, changeExpected(refused, "/body/code", "conflict"), generated],
  ["pointer", id, refused, "/body/details/generated_at"],
] as const)(
  "rejects a borrowed Delete instant by %s",
  (_name, scenarioId, target, path) => {
    expect(registeredCapture(scenarioId, target, path)).toBeUndefined();
  },
);

it("captures the stale refusal's instant at History row four and binds only its received instant", () => {
  expect(
    registeredCapture(id, history, occurred)?.("2020-01-02T03:04:05Z"),
  ).toBe(true);
  expect(isCaptureEquality(id, history, received, occurred)).toBe(true);
  expect(
    isCaptureEquality(id, history, received.replace("/4/", "/3/"), occurred),
  ).toBe(false);
  expect(
    registeredCapture(id, history, occurred.replace("/4/", "/3/")),
  ).toBeUndefined();
  expect(
    registeredCapture("unrelated-history", history, occurred),
  ).toBeUndefined();
});

it("binds the dependent Create sequence to the earlier successful blocker Create", () => {
  expect(isSequenceBinding(id, first, seq, second, seq)).toBe(true);
});

it.each([
  ["scenario", "unrelated-create", first, second],
  ["source", id, { ...first, id: "other-create" }, second],
  ["target", id, first, { ...second, id: "other-create" }],
  ["source status", id, changeExpected(first, "/status", 409), second],
  ["target status", id, first, changeExpected(second, "/status", 409)],
  [
    "target operation",
    id,
    first,
    { ...second, input: { kind: "request", method: "GET", path: "/health" } },
  ],
] as const)(
  "refuses the dependent Create sequence outside its %s",
  (_name, scenarioId, source, target) => {
    expect(isSequenceBinding(scenarioId, source, seq, target, seq)).toBe(false);
  },
);

it("credits Delete latest only on the 409 with its literal Version fields", () => {
  const row = "http.task-version.tasks-delete.409.latest";
  const spec = taskVersionSource(row, step("delete-stale"));
  expect(spec).toBeDefined();
  if (!spec) throw new Error("Missing Delete 409 witness");
  expect(taskVersionSource(row, edit)).toBeUndefined();
  expect(
    observedTaskVersion(
      { status: 409, body: { latest: { version: 2 } } },
      spec,
      "rewrite",
    ),
  ).toBe(2);
  expect(
    observedTaskVersion(
      { status: 409, body: { latest: { entity_version: 1, row_version: 2 } } },
      spec,
      "candidate",
    ),
  ).toBe(2);
  expect(
    observedTaskVersion(
      { status: 422, body: { latest: { version: 2 } } },
      spec,
      "rewrite",
    ),
  ).toBeUndefined();
  expect(
    observedTaskVersion({ status: 409, body: { version: 2 } }, spec, "rewrite"),
  ).toBeUndefined();
});

import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { m63Accepts, m63Normalization } from "../src/oracle-m63.ts";
import { matchesM63Step } from "../src/oracle-m63-steps.ts";
import {
  isProfileScopePosition,
  profileScopeCliPlans,
  profileScopeHttpPlans,
  profileScopeScenario,
  profileScopeSteps,
} from "../src/oracle-profile-scope.ts";
import { oracleRules } from "../src/oracle-rules.ts";
import { decodeScenario } from "../src/scenario.ts";

// P1 886e3d5a. The Scenario file is candidate 15's literals around the inputs of
// harness/src/oracle-profile-scope.ts. These tests keep the two together and keep the witnesses honest.

const file = new URL("../scenarios/cli-profile-scope.json", import.meta.url);
const document = JSON.parse(readFileSync(file, "utf8"));
const scenario = decodeScenario(document);
const withWitness = (
  change: (witnesses: Record<string, unknown>[]) => void,
) => {
  const copy = structuredClone(document) as {
    differences: Record<string, unknown>[];
  };
  change(copy.differences);
  return copy;
};

it("runs the plan: the same steps, in the same order, with the same inputs and bindings", () => {
  expect(scenario.id).toBe(profileScopeScenario);
  expect(scenario.steps.map(({ id }) => id)).toEqual(
    profileScopeSteps.map(({ id }) => id),
  );
  for (const [index, planned] of profileScopeSteps.entries()) {
    const step = scenario.steps[index];
    expect(step?.surface).toBe(planned.surface);
    expect(step?.input).toEqual(planned.input);
    expect(step?.bindings ?? []).toEqual(planned.bindings ?? []);
  }
});

it("brackets every arm: rows and span read the position of the arm's own two writes", () => {
  const arms = new Set(
    scenario.steps
      .map(({ id }) => /^ps-([a-z]+)-open$/u.exec(id)?.[1])
      .filter((arm): arm is string => arm !== undefined),
  );
  expect([...arms]).toEqual(["a", "b", "c", "d", "h", "e", "g", "f"]);
  for (const arm of arms) {
    const open = `ps-${arm}-open`;
    const close = `ps-${arm}-close`;
    const ids = scenario.steps.map(({ id }) => id);
    expect(ids.indexOf(open)).toBeLessThan(ids.indexOf(close));
    const span = scenario.steps.find(({ id }) => id === `ps-${arm}-span`);
    expect(span?.bindings).toEqual([
      {
        inputPath: "/from",
        step: open,
        path: "/output/value/operation_position/seq",
      },
      {
        inputPath: "/to",
        step: close,
        path: "/output/value/operation_position/seq",
      },
    ]);
    // Every rows step of the arm counts from its own opening write and sits before its closing write.
    for (const step of scenario.steps) {
      const input = step.input as { kind?: string };
      if (input.kind !== "auth-rejections" || !step.id.startsWith(`ps-${arm}`))
        continue;
      expect(step.bindings?.[0]).toEqual({
        inputPath: "/since",
        step: open,
        path: "/output/value/operation_position/seq",
      });
    }
  }
});

it("plans every CLI step and every HTTP request as exactly one planned operation, so the classifier knows its leaves", () => {
  const planned = scenario.steps.filter(
    (step) =>
      step.surface === "cli" ||
      (step.input as { kind?: string }).kind === "request",
  );
  expect(planned.length).toBe(
    profileScopeCliPlans.length + profileScopeHttpPlans.length,
  );
  for (const step of planned) expect(matchesM63Step(step), step.id).toBe(true);
  // The audit steps are no plan: they carry nothing volatile, so no rule applies to them.
  for (const step of scenario.steps)
    if (
      (step.input as { kind?: string }).kind?.startsWith("audit") ||
      (step.input as { kind?: string }).kind === "auth-rejections" ||
      (step.input as { kind?: string }).kind === "auth-window"
    )
      expect(matchesM63Step(step), step.id).toBe(false);
});

it("normalizes the position of its own writes and nobody else's, as a positive integer", () => {
  const open = scenario.steps.find(({ id }) => id === "ps-a-open");
  if (!open) throw new Error("ps-a-open is missing");
  expect(
    m63Normalization(open, "/output/value/operation_position/seq")?.kind,
  ).toBe("position");
  expect(
    m63Normalization(open, "/output/value/operation_position/generation"),
  ).toBeUndefined();
  expect(
    isProfileScopePosition("ps-a-open", "/body/operation_position/seq"),
  ).toBe(true);
  expect(
    isProfileScopePosition(
      "move-mover",
      "/output/value/operation_position/seq",
    ),
  ).toBe(false);
  expect(m63Accepts("position", 1)).toBe(true);
  expect(m63Accepts("position", 0)).toBe(false);
  expect(m63Accepts("position", "7")).toBe(false);
  expect(m63Accepts("position", 1.5)).toBe(false);
});

it("witnesses exactly the rows the Ledger names, each location once", () => {
  const witnesses = scenario.differences ?? [];
  const byRow = new Map<string, number>();
  for (const { row } of witnesses) byRow.set(row, (byRow.get(row) ?? 0) + 1);
  expect(Object.fromEntries(byRow)).toEqual({
    "cli.audit.destination-label": 5,
    "cli.audit.preparatory-read": 11,
    "cli.audit.refused-read-label": 12,
    "cli.audit.row-profile-by-name": 5,
    "cli.audit.unscoped-absent-destination": 2,
    "cli.task-version.add.task": 51,
    "http.header.contract-major": 5,
  });
  const places = witnesses.map(({ step, path }) => `${step}:${path}`);
  expect(new Set(places).size).toBe(places.length);
  expect(() => oracleRules(scenario)).not.toThrow();
});

it("refuses a witness that moves a literal, a step or a pointer the Ledger fixed", () => {
  const first = (witnesses: Record<string, unknown>[]) => {
    const found = witnesses.find(
      ({ row }) => row === "cli.audit.refused-read-label",
    );
    if (!found) throw new Error("no read-label witness");
    return found;
  };
  // A literal that is not the Ledger's.
  expect(() =>
    oracleRules(
      decodeScenario(
        withWitness((witnesses) => {
          first(witnesses).rewrite = { kind: "value", value: "mutate" };
        }),
      ),
    ),
  ).toThrow("fixed literals");
  // A pointer the row does not place.
  expect(() =>
    oracleRules(
      decodeScenario(
        withWitness((witnesses) => {
          first(witnesses).path = "/rows/0/detail";
        }),
      ),
    ),
  ).toThrow("outside the Ledger operation or pointer");
  // A step the row does not apply to.
  expect(() =>
    oracleRules(
      decodeScenario(
        withWitness((witnesses) => {
          first(witnesses).step = "ps-d07-rows";
        }),
      ),
    ),
  ).toThrow("outside the Ledger operation or pointer");
  // A row without a spec or without an approved ruling.
  expect(() =>
    oracleRules(
      decodeScenario(
        withWitness((witnesses) => {
          first(witnesses).ruling = "decisions.md#another ruling";
        }),
      ),
    ),
  ).toThrow("exact ruling");
});

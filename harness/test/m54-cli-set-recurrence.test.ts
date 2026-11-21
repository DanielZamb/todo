import { expect, it } from "@effect/vitest";
import { oracleRules } from "../src/oracle-rules.ts";
import {
  isCaptureEquality,
  registeredCapture,
  registeredNormalization,
} from "../src/oracle-volatility.ts";
import { loadScenario } from "../src/scenario.ts";

const scenario = await loadScenario(
  new URL("../scenarios/cli-m54-set-recurrence.json", import.meta.url),
);
const clock = "/output/value/generated_at";
function step(id: string) {
  const found = scenario.steps.find((entry) => entry.id === id);
  if (!found) throw new Error(id);
  return found;
}

it("registers the seven CLI receipts and each typed capture", () => {
  expect(() => oracleRules(scenario)).not.toThrow();
  expect(scenario.normalize.length).toBe(7);
  expect(scenario.steps.flatMap((s) => s.capture ?? []).length).toBe(9);
  for (const s of scenario.steps) {
    expect(
      registeredNormalization(s, clock, scenario.id)?.accepts(
        "2026-04-01T00:00:00Z",
      ),
    ).toBe(true);
    expect(
      registeredNormalization(s, "/output/value/task/updated_at", scenario.id),
    ).toBeUndefined();
  }
  const actor = registeredCapture(
    scenario.id,
    step("history-anchor"),
    "/output/value/entries/0/actor",
  );
  expect(actor?.("1234567890abcdef1234567890abcdef")).toBe(true);
  expect(actor?.("actor")).toBe(false);
  expect(
    registeredCapture(
      scenario.id,
      step("history"),
      "/output/value/entries/0/actor",
    ),
  ).toBeUndefined();
  const attach = step("attach");
  const id = registeredCapture(
    scenario.id,
    attach,
    "/output/value/task/occurrence/id",
  );
  expect(id?.("00000000-0000-4000-8000-000000000001")).toBe(true);
  expect(id?.("not-an-occurrence-id")).toBe(false);
  expect(
    isCaptureEquality(
      scenario.id,
      attach,
      "/output/value/task/occurrence/series_id",
      "/output/value/task/series_id",
    ),
  ).toBe(true);
  expect(
    isCaptureEquality(
      scenario.id,
      attach,
      "/output/value/task/occurrence/id",
      "/output/value/task/series_id",
    ),
  ).toBe(false);
});

it("refuses a different command, Version, Profile or binding at the same step", () => {
  const detach = step("detach");
  for (const argv of [
    ["show", null, "--expected-version", "2", "--recurrence", ""],
    ["edit", null, "--expected-version", "1", "--recurrence", ""],
    ["edit", null, "--expected-version", "2", "--recurrence", "null"],
  ]) {
    const changed = {
      ...detach,
      input: {
        argv: [...argv, "--profile", "m54-cli", "--format", "json"],
        output: "json",
      },
    };
    expect(
      registeredNormalization(changed, clock, scenario.id),
    ).toBeUndefined();
    expect(
      registeredCapture(scenario.id, changed, "/output/value/task/updated_at"),
    ).toBeUndefined();
  }
  const foreign = {
    ...detach,
    input: {
      argv: [
        "edit",
        null,
        "--expected-version",
        "2",
        "--recurrence",
        "",
        "--profile",
        "other",
        "--format",
        "json",
      ],
      output: "json",
    },
  };
  expect(registeredNormalization(foreign, clock, scenario.id)).toBeUndefined();
  expect(
    registeredNormalization({ ...detach, bindings: [] }, clock, scenario.id),
  ).toBeUndefined();
});

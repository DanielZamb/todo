import { isDeepStrictEqual } from "node:util";
import type { ScenarioStep } from "./scenario.ts";

/** The two M5-6 List reads. Each returns every visible Task, seven in all. */
export const m56ListSteps = ["pre-list", "post-list"] as const;
export const m56ListArgv = [
  "list",
  "--profile",
  "m56-cli",
  "--credential-profile",
  "m56-session",
  "--format",
  "json",
] as const;
export const m56ListLength = 7;

const tasksPath = "/output/value/tasks";

export function expectsValue(
  step: ScenarioStep,
  path: string,
  value: string | number | boolean,
) {
  return step.expect.some(
    (check) => check.path === path && "value" in check && check.value === value,
  );
}

/** True when the step's Scenario expects at least `count` Tasks in its JSON reply. */
export function expectsTasks(step: ScenarioStep, count: number) {
  return step.expect.some(
    (check) =>
      check.path === tasksPath &&
      "arrayLength" in check &&
      check.arrayLength >= count,
  );
}

/** The List reads whose seven Tasks all carry a Version witness. */
export function m56ListRead(step: ScenarioStep) {
  return (
    step.surface === "cli" &&
    (m56ListSteps as readonly string[]).includes(step.id) &&
    isDeepStrictEqual(step.input, { argv: m56ListArgv, output: "json" }) &&
    !step.bindings?.length &&
    expectsValue(step, "/exitCode", 0) &&
    step.expect.some(
      (check) =>
        check.path === tasksPath &&
        "arrayLength" in check &&
        check.arrayLength === m56ListLength,
    )
  );
}

import type { ScenarioStep } from "./scenario.ts";

export function expectsValue(
  step: ScenarioStep,
  path: string,
  value: string | number | boolean,
) {
  return step.expect.some(
    (check) => check.path === path && "value" in check && check.value === value,
  );
}

import type { ScenarioResult } from "../src/scenario-runner.ts";

/**
 * What a Scenario result says about its own failure, as the message of the assertion that compares
 * it. A `toMatchObject` diff shows only the leaves that differ; a teardown failure names, besides, the
 * process group and the scratch root it could not release, and the causes behind them.
 */
export function resultDetail(result: Pick<ScenarioResult, "kind"> & object) {
  const failure = (result as { failure?: unknown }).failure;
  return result.kind === "passed"
    ? "The Scenario passed."
    : `The Scenario failed: ${JSON.stringify(failure, null, 2)}`;
}

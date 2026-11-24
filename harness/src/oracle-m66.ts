import type { ScenarioStep } from "./scenario.ts";

// M6-6: the Oracle's registration for the two reset-passphrase Scenarios, kept out of the shared volatility rules. Every JSON reply of
// these Scenarios is a CLI receipt that carries the CLI's own clock, and a successful login also carries the Session's expiry, which is
// that clock plus seven days. Nothing else in a reply is volatile, so nothing else is normalized: a rewrite-only key (an
// `operation_position` on the reset reply) is a difference and is meant to be seen.
export const m66Scenarios = [
  "cli-m66-reset-passphrase",
  "cli-m66-candidate-identity",
] as const;

export const isM66Scenario = (scenarioId: string | undefined) =>
  m66Scenarios.some((id) => id === scenarioId);

const succeeds = (step: ScenarioStep) =>
  step.expect.some(
    (entry) =>
      entry.path === "/exitCode" && "value" in entry && entry.value === 0,
  );

export function m66Normalization(step: ScenarioStep, path: string) {
  if (step.surface !== "cli") return undefined;
  const input = step.input as { argv?: unknown; output?: unknown };
  if (input.output !== "json" || !Array.isArray(input.argv)) return undefined;
  if (path === "/output/value/generated_at")
    return "The CLI samples its clock when it prints this reply; no earlier or later response returns it.";
  if (
    path === "/output/value/expires_at" &&
    input.argv[0] === "login" &&
    succeeds(step)
  )
    return "A Session lasts seven days from the sign-in, which the CLI stamps from its clock; no earlier response returns it.";
  return undefined;
}

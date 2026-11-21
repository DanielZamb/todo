import { isDeepStrictEqual } from "node:util";
import { Schema } from "effect";
import {
  isResponseStep,
  matchesHttpOperation,
} from "../src/oracle-operation.ts";
import type { Scenario, ScenarioStep } from "../src/scenario.ts";
import type { ScenarioResult } from "../src/scenario-runner.ts";

type Witness = NonNullable<Scenario["differences"]>[number];
type Location = {
  readonly path: string;
  readonly candidate?: Witness["candidate"];
  readonly rewrite?: Witness["rewrite"];
};
type WitnessSpec = {
  readonly appliesTo: (step: ScenarioStep) => boolean;
  readonly locations: readonly Location[];
  readonly droppedRoute?: {
    readonly method: string;
    readonly pathname: string;
  };
};

const specs: ReadonlyMap<string, WitnessSpec> = new Map<string, WitnessSpec>([
  [
    "http.health.contract-major",
    {
      appliesTo: (step) => matchesHttpOperation(step, "GET", ["health"]),
      locations: [
        {
          path: "/body/contract_major",
          candidate: { kind: "missing" },
          rewrite: { kind: "value", value: 1 },
        },
      ],
    },
  ],
  [
    "http.header.contract-major",
    {
      appliesTo: isResponseStep,
      locations: [
        {
          path: "/headers/x-todo-contract-major",
          candidate: { kind: "missing" },
          rewrite: { kind: "value", value: "1" },
        },
      ],
    },
  ],
  [
    "http.operation.local.nudge",
    {
      appliesTo: (step) =>
        matchesHttpOperation(step, "POST", ["local", "nudge"], true),
      droppedRoute: { method: "POST", pathname: "/local/nudge" },
      locations: [
        { path: "/status", rewrite: { kind: "value", value: 404 } },
        { path: "/contentType" },
        { path: "/body" },
      ],
    },
  ],
]);

export function witnessSpecProblem(step: ScenarioStep, witness: Witness) {
  const spec = specs.get(witness.row);
  if (!spec) return "row has no witness spec";
  const location = spec.locations.find(({ path }) => path === witness.path);
  if (!location || !spec.appliesTo(step))
    return "witness is outside the Ledger operation or pointer";
  if (
    (location.candidate &&
      !isDeepStrictEqual(location.candidate, witness.candidate)) ||
    (location.rewrite && !isDeepStrictEqual(location.rewrite, witness.rewrite))
  )
    return "witness differs from the Ledger's fixed literals";
  return undefined;
}

const isProbe = Schema.is(
  Schema.Struct({
    kind: Schema.Literal("http-probe"),
    method: Schema.String,
    pathname: Schema.String,
    declared: Schema.Boolean,
    status: Schema.Number,
  }),
);

export function witnessHasEvidence(
  witness: Witness,
  candidate: ScenarioResult,
  rewrite: ScenarioResult,
) {
  const route = specs.get(witness.row)?.droppedRoute;
  if (!route) return true;
  const { method, pathname } = route;
  function observed(run: ScenarioResult, declared: boolean) {
    return run.evidence?.some(
      ({ step, raw }) =>
        step === witness.step &&
        isProbe(raw) &&
        raw.method === method &&
        raw.pathname === pathname &&
        raw.declared === declared &&
        (declared || raw.status === 404),
    );
  }
  return observed(candidate, true) && observed(rewrite, false);
}

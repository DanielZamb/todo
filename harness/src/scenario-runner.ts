import { isDeepStrictEqual } from "node:util";
import { Schema } from "effect";
import { untilAborted } from "./process-group.ts";
import {
  bindingDestination,
  decodeScenario,
  type Scenario,
  type ScenarioBinding,
  type ScenarioStep,
  type ScenarioSurface,
  ScenarioValidationError,
} from "./scenario.ts";
import { bindPointer, isJsonScalar, readPointer } from "./scenario-pointer.ts";

type Json = Schema.Json;
type Observation = {
  readonly id: string;
  readonly surface: ScenarioSurface;
  readonly observed: Json;
};
type Difference = {
  readonly path: string;
  readonly expected: Json;
  readonly actual:
    | { readonly kind: "value"; readonly value: Json }
    | { readonly kind: "missing" };
};
type ScenarioFailure =
  | { kind: "assertion"; step: string; differences: readonly Difference[] }
  | { kind: "normalization"; step: string; path: string }
  | { kind: "binding"; step: string; fromStep: string; path: string }
  | { kind: "driver"; step: string; surface: ScenarioSurface; message: string }
  | { kind: "aborted"; step: string | null; message: string }
  | { kind: "session"; message: string };

export type ScenarioResult = {
  readonly scenarioId: string;
  readonly boundary?: string;
  readonly normalize: Scenario["normalize"];
  readonly steps: readonly Observation[];
} & ({ kind: "passed" } | { kind: "failed"; failure: ScenarioFailure });

export type ScenarioDriver<Session> = (context: {
  session: Session;
  input: Json;
  signal: AbortSignal;
}) => Promise<Json>;

type RunOptions<Session> = {
  withSession<A>(
    use: (session: Session) => Promise<A>,
    signal: AbortSignal,
  ): Promise<A>;
  drivers: Readonly<Partial<Record<ScenarioSurface, ScenarioDriver<Session>>>>;
  signal?: AbortSignal;
};

const decodeObservation = Schema.decodeUnknownSync(Schema.Json);

function describe(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause);
}

function resolveBindings(
  template: Json,
  bindings: readonly ScenarioBinding[],
  observations: ReadonlyMap<string, Json>,
  step: string,
):
  | { kind: "resolved"; value: Json }
  | Extract<ScenarioFailure, { kind: "binding" }> {
  let resolved = template;
  for (const binding of bindings) {
    const previous = observations.get(binding.step);
    const value =
      previous === undefined ? undefined : readPointer(previous, binding.path);
    if (value === undefined || !isJsonScalar(value))
      return {
        kind: "binding",
        step,
        fromStep: binding.step,
        path: binding.path,
      };
    resolved = bindPointer(resolved, bindingDestination(binding), value);
  }
  return { kind: "resolved", value: resolved };
}

function differences(expectations: ScenarioStep["expect"], observed: Json) {
  const failures: Difference[] = [];
  for (const { path, value } of expectations) {
    const actual = readPointer(observed, path);
    if (!isDeepStrictEqual(actual, value))
      failures.push({
        path,
        expected: value,
        actual:
          actual === undefined
            ? { kind: "missing" }
            : { kind: "value", value: actual },
      });
  }
  return failures;
}

export async function runScenario<Session>(
  document: unknown,
  {
    withSession,
    drivers,
    signal = new AbortController().signal,
  }: RunOptions<Session>,
): Promise<ScenarioResult> {
  const scenario = decodeScenario(document);
  const plan = scenario.steps.map((step) => {
    const driver = drivers[step.surface];
    if (!driver)
      throw new ScenarioValidationError(
        `Scenario "${scenario.id}" step "${step.id}": no Driver registered for "${step.surface}"`,
      );
    return { step, driver };
  });
  const steps: Observation[] = [];
  const report = {
    scenarioId: scenario.id,
    ...(scenario.boundary !== undefined && { boundary: scenario.boundary }),
    normalize: scenario.normalize,
    steps,
  };
  let activeStep: string | null = null;
  try {
    signal.throwIfAborted();
    const failure = await withSession(
      async (session): Promise<ScenarioFailure | undefined> => {
        const observations = new Map<string, Json>();
        for (const { step, driver } of plan) {
          activeStep = step.id;
          signal.throwIfAborted();
          const input = resolveBindings(
            step.input,
            step.bindings ?? [],
            observations,
            step.id,
          );
          if (input.kind === "binding") return input;
          const expectations = [];
          for (const { path, value, bindings } of step.expect) {
            const expected = resolveBindings(
              value,
              bindings ?? [],
              observations,
              step.id,
            );
            if (expected.kind === "binding") return expected;
            expectations.push({ path, value: expected.value });
          }
          let observed: Json;
          try {
            const value = await untilAborted(signal, async () =>
              driver({ session, input: input.value, signal }),
            );
            signal.throwIfAborted();
            observed = structuredClone(decodeObservation(value));
          } catch (cause) {
            if (signal.aborted && cause === signal.reason) throw cause;
            return {
              kind: "driver",
              step: step.id,
              surface: step.surface,
              message: describe(cause),
            };
          }
          steps.push({ id: step.id, surface: step.surface, observed });
          const failed = differences(expectations, observed);
          if (failed.length > 0)
            return { kind: "assertion", step: step.id, differences: failed };
          for (const { step: stepId, path } of scenario.normalize) {
            if (stepId !== step.id) continue;
            const value = readPointer(observed, path);
            if (value === undefined || !isJsonScalar(value))
              return { kind: "normalization", step: step.id, path };
          }
          observations.set(step.id, observed);
        }
      },
      signal,
    );
    if (failure) return { ...report, kind: "failed", failure };
    signal.throwIfAborted();
    return { ...report, kind: "passed" };
  } catch (cause) {
    const message = describe(cause);
    return {
      ...report,
      kind: "failed",
      failure:
        signal.aborted && cause === signal.reason
          ? { kind: "aborted", step: activeStep, message }
          : { kind: "session", message },
    };
  }
}

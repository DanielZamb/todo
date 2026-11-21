import { readFile } from "node:fs/promises";
import { Schema } from "effect";
import {
  JsonPointer,
  NormalizedPointer,
  readPointer,
} from "./scenario-pointer.ts";

const Id = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u, {
    message: "Use lowercase letters, digits and single hyphens for ids",
  }),
);
const Surface = Schema.Literals(["http", "cli", "sse", "electron"]);
const bindingSource = { step: Id, path: JsonPointer };
const InputBinding = Schema.Struct({
  inputPath: JsonPointer,
  ...bindingSource,
});
const ExpectedBinding = Schema.Struct({
  valuePath: JsonPointer,
  ...bindingSource,
});
const Expectation = Schema.Struct({
  path: JsonPointer,
  value: Schema.Json,
  bindings: Schema.optionalKey(Schema.Array(ExpectedBinding)),
});
const Step = Schema.Struct({
  id: Id,
  surface: Surface,
  input: Schema.Json,
  expect: Schema.Array(Expectation),
  bindings: Schema.optionalKey(Schema.Array(InputBinding)),
});
const Scenario = Schema.Struct({
  id: Id,
  boundary: Schema.optionalKey(Schema.NonEmptyString),
  steps: Schema.NonEmptyArray(Step),
  normalize: Schema.Array(Schema.Struct({ step: Id, path: NormalizedPointer })),
});

export type Scenario = typeof Scenario.Type;
export type ScenarioStep = typeof Step.Type;
export type ScenarioSurface = typeof Surface.Type;
export type ScenarioBinding =
  | typeof InputBinding.Type
  | typeof ExpectedBinding.Type;

export function bindingDestination(binding: ScenarioBinding) {
  return "inputPath" in binding ? binding.inputPath : binding.valuePath;
}

export class ScenarioValidationError extends Error {
  override readonly name = "ScenarioValidationError";
}

const decode = Schema.decodeUnknownSync(Scenario, {
  onExcessProperty: "error",
});

function validateSlots(
  id: string,
  earlier: ReadonlySet<string>,
  template: Schema.Json,
  bindings: readonly ScenarioBinding[],
  slot: "input" | "expected value",
) {
  const destinations = new Set<string>();
  for (const binding of bindings) {
    if (!earlier.has(binding.step))
      throw new Error(
        `Step "${id}" binds to "${binding.step}", which must be an earlier step`,
      );
    const destination = bindingDestination(binding);
    if (destinations.has(destination))
      throw new Error(`Step "${id}" repeats ${slot} slot "${destination}"`);
    if (readPointer(template, destination) !== null)
      throw new Error(
        `Step "${id}" needs a null ${slot} slot at "${destination}"`,
      );
    destinations.add(destination);
  }
}

export function decodeScenario(document: unknown): Scenario {
  try {
    const scenario = structuredClone(decode(document));
    if (
      !scenario.boundary &&
      scenario.steps.some(({ surface }) => surface === "electron")
    )
      throw new Error("An Electron Scenario needs a boundary label");
    const earlier = new Set<string>();
    for (const step of scenario.steps) {
      if (earlier.has(step.id))
        throw new Error(`Duplicate step id "${step.id}"`);
      validateSlots(step.id, earlier, step.input, step.bindings ?? [], "input");
      for (const { value, bindings } of step.expect)
        validateSlots(
          step.id,
          earlier,
          value,
          bindings ?? [],
          "expected value",
        );
      earlier.add(step.id);
    }
    const normalized = new Set<string>();
    for (const { step, path } of scenario.normalize) {
      if (!earlier.has(step))
        throw new Error(`normalize names unknown step "${step}"`);
      const key = `${step}:${path}`;
      if (normalized.has(key))
        throw new Error(`normalize repeats "${path}" for step "${step}"`);
      normalized.add(key);
    }
    return scenario;
  } catch (cause) {
    const id =
      typeof document === "object" &&
      document !== null &&
      "id" in document &&
      typeof document.id === "string"
        ? ` ${JSON.stringify(document.id)}`
        : "";
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new ScenarioValidationError(`Scenario${id}: ${reason}`, { cause });
  }
}

export async function loadScenario(file: string | URL): Promise<Scenario> {
  try {
    return decodeScenario(JSON.parse(await readFile(file, "utf8")));
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new ScenarioValidationError(`Scenario file ${file}: ${reason}`, {
      cause,
    });
  }
}

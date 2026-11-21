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
const Step = Schema.Struct({
  id: Id,
  surface: Surface,
  input: Schema.Json,
  expect: Schema.Array(
    Schema.Struct({ path: JsonPointer, value: Schema.Json }),
  ),
  bindings: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ inputPath: JsonPointer, step: Id, path: JsonPointer }),
    ),
  ),
});
const Scenario = Schema.Struct({
  id: Id,
  steps: Schema.NonEmptyArray(Step),
  normalize: Schema.Array(Schema.Struct({ step: Id, path: NormalizedPointer })),
});

export type Scenario = typeof Scenario.Type;
export type ScenarioStep = typeof Step.Type;
export type ScenarioSurface = typeof Surface.Type;

export class ScenarioValidationError extends Error {
  override readonly name = "ScenarioValidationError";
}

const decode = Schema.decodeUnknownSync(Scenario, {
  onExcessProperty: "error",
});

export function decodeScenario(document: unknown): Scenario {
  try {
    const scenario = structuredClone(decode(document));
    const earlier = new Set<string>();
    for (const step of scenario.steps) {
      if (earlier.has(step.id))
        throw new Error(`Duplicate step id "${step.id}"`);
      const inputPaths = new Set<string>();
      for (const binding of step.bindings ?? []) {
        if (!earlier.has(binding.step))
          throw new Error(
            `Step "${step.id}" binds to "${binding.step}", which must be an earlier step`,
          );
        if (inputPaths.has(binding.inputPath))
          throw new Error(
            `Step "${step.id}" repeats input slot "${binding.inputPath}"`,
          );
        if (readPointer(step.input, binding.inputPath) !== null)
          throw new Error(
            `Step "${step.id}" needs a null input slot at "${binding.inputPath}"`,
          );
        inputPaths.add(binding.inputPath);
      }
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

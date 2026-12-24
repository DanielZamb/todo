import { readFile } from "node:fs/promises";
import { Schema } from "effect";
import { validateByteParts } from "./scenario-bytes.ts";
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
const BindingSource = Schema.Struct(bindingSource);
const InputBinding = Schema.Struct({
  inputPath: JsonPointer,
  ...bindingSource,
  versionRow: Schema.optionalKey(Schema.NonEmptyString),
  format: Schema.optionalKey(Schema.Literal("decimal")),
});
const ExpectedBinding = Schema.Struct({
  valuePath: JsonPointer,
  ...bindingSource,
  seqOffset: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
});
const JsonExpectation = Schema.Struct({
  path: JsonPointer,
  value: Schema.Json,
  bindings: Schema.optionalKey(Schema.Array(ExpectedBinding)),
});
const RankPart = Schema.Struct({
  rank: BindingSource,
  among: Schema.NonEmptyArray(BindingSource),
});
const SortedItem = Schema.Struct({
  key: BindingSource,
  parts: Schema.Array(Schema.Union([Schema.String, BindingSource, RankPart])),
});
const SortedPart = Schema.Struct({ sorted: Schema.NonEmptyArray(SortedItem) });
const ByteExpectation = Schema.Struct({
  path: JsonPointer,
  bytes: Schema.Array(
    Schema.Union([Schema.String, BindingSource, SortedPart, RankPart]),
  ),
});
const ArrayLengthExpectation = Schema.Struct({
  path: JsonPointer,
  arrayLength: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
const Expectation = Schema.Union([
  JsonExpectation,
  ByteExpectation,
  ArrayLengthExpectation,
  Schema.Struct({
    path: JsonPointer,
    derived: Schema.Literal("import-public-order"),
  }),
]);
const LiteralObservation = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("missing") }),
  Schema.Struct({ kind: Schema.Literal("value"), value: Schema.Json }),
]);
const LedgerDifference = Schema.Struct({
  row: Schema.NonEmptyString,
  ruling: Schema.NonEmptyString,
  ...bindingSource,
  candidate: LiteralObservation,
  rewrite: Schema.Union([
    LiteralObservation,
    Schema.Struct({ kind: Schema.Literal("import-snapshot-id") }),
  ]),
});
const Step = Schema.Struct({
  id: Id,
  surface: Surface,
  input: Schema.Json,
  expect: Schema.Array(Expectation),
  bindings: Schema.optionalKey(Schema.Array(InputBinding)),
  /**
   * Whether a CLI refusal that prints a message the CLI also prints without asking the server ("Profile not found; run todo init --profile ...",
   * "target Profile not found; ...") reached the server. `server`: the CLI sent the request and the server refused it, so the rewrite must have recorded
   * a row for it. `absent`: the server authorized the request but the Profile never existed. `local`: the CLI refused on its own, so no build writes one. Every step that prints one of those two messages names which
   * (a test fails on a step that does not); nothing decides it from the output, because the output is the same.
   */
  refusal: Schema.optionalKey(Schema.Literals(["server", "local", "absent"])),
  capture: Schema.optionalKey(Schema.Array(JsonPointer)),
  equalsCapture: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        path: JsonPointer,
        from: JsonPointer,
      }),
    ),
  ),
});
const Scenario = Schema.Struct({
  id: Id,
  boundary: Schema.optionalKey(Schema.NonEmptyString),
  /**
   * `"outcome"`: parity matches candidate 15's outcome, not its method (owner, 2026-11-22 12:30; ADR-0010, addendum). The Oracle then compares
   * Operation-log positions by order and records the differences it accepts as `method` differences. Absent: every leaf is compared exactly.
   */
  parity: Schema.optionalKey(Schema.Literal("outcome")),
  steps: Schema.NonEmptyArray(Step),
  normalize: Schema.Array(Schema.Struct({ step: Id, path: NormalizedPointer })),
  differences: Schema.optionalKey(Schema.Array(LedgerDifference)),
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
    const captures = new Map<string, ReadonlySet<string>>();
    for (const step of scenario.steps) {
      if (earlier.has(step.id))
        throw new Error(`Duplicate step id "${step.id}"`);
      validateSlots(step.id, earlier, step.input, step.bindings ?? [], "input");
      for (const expectation of step.expect) {
        if ("bytes" in expectation) {
          validateByteParts(step.id, expectation.bytes, captures);
        } else if ("value" in expectation) {
          validateSlots(
            step.id,
            earlier,
            expectation.value,
            expectation.bindings ?? [],
            "expected value",
          );
        }
      }
      earlier.add(step.id);
      captures.set(step.id, new Set(step.capture ?? []));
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

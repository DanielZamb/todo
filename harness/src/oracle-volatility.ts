import { Schema } from "effect";
import { bindsSelector, matchesHttpOperation } from "./oracle-operation.ts";
import type { ScenarioStep } from "./scenario.ts";

const utcInstant = Schema.String.check(
  Schema.isPattern(
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/u,
  ),
  Schema.makeFilter((value) => {
    const date = value.slice(0, 10);
    const millis = Date.parse(date);
    return (
      Number.isFinite(millis) &&
      new Date(millis).toISOString().slice(0, 10) === date
    );
  }),
);
const normalization = {
  "cli init": new Map([
    [
      "/output/value/generated_at",
      {
        valueType: "RFC 3339 UTC instant",
        reason:
          "The CLI reads the wall clock for each init receipt. No earlier operation returns that receipt's timestamp.",
        accepts: Schema.is(utcInstant),
      },
    ],
  ]),
};

const readInit = Schema.decodeUnknownOption(
  Schema.Struct({
    output: Schema.Literal("json"),
    argv: Schema.Tuple([
      Schema.Literal("init"),
      Schema.Literal("--profile"),
      Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]*$/u)),
      Schema.Literal("--password-stdin"),
      Schema.Literal("--format"),
      Schema.Literal("json"),
    ]),
  }),
);

export function registeredNormalization(step: ScenarioStep, path: string) {
  if (
    step.surface !== "cli" ||
    bindsSelector(step, "/argv", "/output") ||
    readInit(step.input)._tag !== "Some"
  )
    return undefined;
  return normalization["cli init"].get(path);
}

const list = ["profiles", null, "tasks"] as const;
const detail = [...list, null] as const;
const history = [...detail, "history"] as const;
const created = "/body/created_at";
const updated = "/body/updated_at";
const seq = "/body/operation_position/seq";
const historyInstants = new Map<string, string>(
  [0, 1, 2, 3, 4].map(
    (row) =>
      [
        `/body/${row}/event/occurred_at`,
        `/body/${row}/event/violations/0/received/occurred_at`,
      ] as const,
  ),
);
const nonEmpty = Schema.is(Schema.NonEmptyString);
const instant = Schema.is(utcInstant);
const positive = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

function expectsValue(
  step: ScenarioStep,
  path: string,
  value: string | number,
) {
  return step.expect.some(
    (check) => check.path === path && "value" in check && check.value === value,
  );
}

function receivedInstant(scenarioId: string, step: ScenarioStep, from: string) {
  if (
    step.id !== "history" ||
    !matchesHttpOperation(step, "GET", history) ||
    !expectsValue(step, "/status", 200)
  )
    return undefined;
  if (scenarioId === "m7-9-missing-targets") return historyInstants.get(from);
  if (scenarioId === "m2-9-task-core" && from === "/body/2/event/occurred_at")
    return historyInstants.get(from);
  if (
    scenarioId === "m7-9-refused-delete" &&
    from === "/body/4/event/occurred_at"
  )
    return historyInstants.get(from);
  return undefined;
}

export function registeredCapture(
  scenarioId: string,
  step: ScenarioStep,
  path: string,
) {
  if (matchesHttpOperation(step, "POST", list)) {
    if (path === "/body/id") return nonEmpty;
    if (path === created) return instant;
    if (path === seq) return positive;
  }
  if (path === updated && matchesHttpOperation(step, "PATCH", detail))
    return instant;
  if (
    scenarioId === "m7-9-refused-delete" &&
    step.id === "delete-unapproved" &&
    path === "/body/generated_at" &&
    matchesHttpOperation(step, "DELETE", detail) &&
    expectsValue(step, "/status", 422) &&
    expectsValue(step, "/body/code", "has_dependencies")
  )
    return instant;
  if (receivedInstant(scenarioId, step, path)) return instant;
  if (matchesHttpOperation(step, "GET", ["auth", "tokens"])) {
    if (path === "/body/0/id") return nonEmpty;
    if (path === "/body/0/created_at" || path === "/body/0/expires_at")
      return instant;
  }
  if (path === "/body/build" && matchesHttpOperation(step, "GET", ["health"]))
    return nonEmpty;
  if (
    path === "/body/generation" &&
    matchesHttpOperation(step, "POST", ["snapshots", null, "restore"])
  )
    return nonEmpty;
  return undefined;
}

export function isCaptureEquality(
  scenarioId: string,
  step: ScenarioStep,
  path: string,
  from: string,
) {
  return (
    step.capture?.some((capture) => capture === from) &&
    ((from === created &&
      path === updated &&
      matchesHttpOperation(step, "POST", list)) ||
      receivedInstant(scenarioId, step, from) === path)
  );
}

export function isSequenceBinding(
  scenarioId: string,
  source: ScenarioStep,
  from: string,
  target: ScenarioStep,
  path: string,
) {
  if (
    from !== seq ||
    !source.capture?.some((capture) => capture === from) ||
    !matchesHttpOperation(source, "POST", list)
  )
    return false;
  if (path !== seq)
    return (
      /^\/body\/(?:0|[1-9]\d*)\/seq$/u.test(path) &&
      matchesHttpOperation(target, "GET", history)
    );
  if (matchesHttpOperation(target, "PATCH", detail)) return true;
  return (
    scenarioId === "m7-9-refused-delete" &&
    source.id === "create-blocker" &&
    target.id === "create-dependent" &&
    expectsValue(source, "/status", 200) &&
    expectsValue(target, "/status", 200) &&
    matchesHttpOperation(target, "POST", list)
  );
}

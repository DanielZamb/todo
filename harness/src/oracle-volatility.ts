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
const rejectedAt = "/body/2/event/occurred_at";
const receivedAt = "/body/2/event/violations/0/received/occurred_at";
const nonEmpty = Schema.is(Schema.NonEmptyString);
const instant = Schema.is(utcInstant);
const positive = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

export function registeredCapture(step: ScenarioStep, path: string) {
  if (matchesHttpOperation(step, "POST", list)) {
    if (path === "/body/id") return nonEmpty;
    if (path === created) return instant;
    if (path === seq) return positive;
  }
  if (path === updated && matchesHttpOperation(step, "PATCH", detail))
    return instant;
  if (path === rejectedAt && matchesHttpOperation(step, "GET", history))
    return instant;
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
  step: ScenarioStep,
  path: string,
  from: string,
) {
  return (
    step.capture?.some((capture) => capture === from) &&
    ((from === created &&
      path === updated &&
      matchesHttpOperation(step, "POST", list)) ||
      (from === rejectedAt &&
        path === receivedAt &&
        matchesHttpOperation(step, "GET", history)))
  );
}

export function isSequenceBinding(
  source: ScenarioStep,
  from: string,
  target: ScenarioStep,
  path: string,
) {
  return (
    from === seq &&
    source.capture?.some((capture) => capture === seq) &&
    matchesHttpOperation(source, "POST", list) &&
    ((path === seq && matchesHttpOperation(target, "PATCH", detail)) ||
      (/^\/body\/(?:0|[1-9]\d*)\/seq$/u.test(path) &&
        matchesHttpOperation(target, "GET", history)))
  );
}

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

export function canCapture(step: ScenarioStep, path: string) {
  return (
    (path === "/body/build" && matchesHttpOperation(step, "GET", ["health"])) ||
    (path === "/body/id" &&
      matchesHttpOperation(step, "POST", ["profiles", null, "tasks"])) ||
    (path === "/body/generation" &&
      matchesHttpOperation(step, "POST", ["snapshots", null, "restore"]))
  );
}

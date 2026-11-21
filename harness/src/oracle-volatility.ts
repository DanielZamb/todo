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
const receiptClocks = {
  init: "The CLI reads the wall clock for each init receipt. No earlier operation returns that receipt's timestamp.",
  add: "The CLI reads the clock when printing the Add receipt, after the Task's creation time has been assigned.",
  edit: "The CLI reads the clock when printing the Edit receipt, after the Task's updated time has been assigned.",
  conflict:
    "The CLI reads the clock when printing the rejected Edit. The latest Task carries its earlier update time.",
  done: "The CLI reads the clock when printing the Done receipt, after the Task's completion time has been assigned.",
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

const title = Schema.String.check(Schema.isPattern(/^[^-\s].*$/su));
const profile = Schema.NonEmptyString;
const taskArg = Schema.NullOr(Schema.NonEmptyString);
const expected = [
  Schema.Literal("--expected-version"),
  Schema.String.check(Schema.isPattern(/^[1-9]\d*$/u)),
] as const;
const format = [
  Schema.Literal("--profile"),
  profile,
  Schema.Literal("--format"),
  Schema.Literal("json"),
] as const;
const taskReceipt = Schema.decodeUnknownOption(
  Schema.Struct({
    output: Schema.Literal("json"),
    argv: Schema.Union([
      Schema.Tuple([Schema.Literal("add"), title, ...format]),
      Schema.Tuple([
        Schema.Literal("edit"),
        taskArg,
        Schema.Literal("--title"),
        title,
        ...expected,
        ...format,
      ]),
      Schema.Tuple([Schema.Literal("done"), taskArg, ...expected, ...format]),
    ]),
  }),
);

function cliTaskReceipt(step: ScenarioStep) {
  if (
    step.surface !== "cli" ||
    step.bindings?.some(({ inputPath }) => inputPath !== "/argv/1")
  )
    return undefined;
  const input = taskReceipt(step.input);
  if (input._tag !== "Some") return undefined;
  const [command] = input.value.argv;
  if (command === "add" && step.bindings?.length) return undefined;
  if (expectsValue(step, "/exitCode", 0)) return command;
  if (
    command === "edit" &&
    expectsValue(step, "/exitCode", 4) &&
    expectsValue(step, "/output/value/code", "occ_conflict")
  )
    return "conflict";
  return undefined;
}

export function registeredNormalization(step: ScenarioStep, path: string) {
  if (step.surface !== "cli" || path !== "/output/value/generated_at")
    return undefined;
  const kind =
    !bindsSelector(step, "/argv", "/output") &&
    readInit(step.input)._tag === "Some"
      ? "init"
      : cliTaskReceipt(step);
  if (!kind) return undefined;
  return {
    valueType: "RFC 3339 UTC instant",
    reason: receiptClocks[kind],
    accepts: instant,
  };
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
const cliTask = "/output/value/task";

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
  const receipt = cliTaskReceipt(step);
  if (receipt === "add") {
    if (path === `${cliTask}/id`) return nonEmpty;
    if (path === `${cliTask}/created_at`) return instant;
  }
  if (
    (receipt === "edit" || receipt === "done") &&
    path === `${cliTask}/updated_at`
  )
    return instant;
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
  const receipt = cliTaskReceipt(step);
  return (
    step.capture?.some((capture) => capture === from) &&
    ((from === created &&
      path === updated &&
      matchesHttpOperation(step, "POST", list)) ||
      (receipt === "add" &&
        from === `${cliTask}/created_at` &&
        path === `${cliTask}/updated_at`) ||
      (receipt === "done" &&
        from === `${cliTask}/updated_at` &&
        path === `${cliTask}/completed_at`) ||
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

import { Schema } from "effect";
import { quickAddReceiptExit } from "./oracle-quick-add.ts";
import { expectsValue } from "./oracle-volatility-shared.ts";
import type { ScenarioStep } from "./scenario.ts";

export const utcInstant = Schema.String.check(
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
export const receiptClocks = {
  init: "The CLI reads the wall clock for each init receipt. No earlier operation returns that receipt's timestamp.",
  add: "The CLI reads the clock when printing the Add receipt, after the Task's creation time has been assigned.",
  list: "Each List samples the CLI clock when it renders its reply. Its Tasks keep the timestamps from their earlier writes.",
  edit: "The CLI reads the clock when printing the Edit receipt, after the Task's updated time has been assigned.",
  conflict:
    "The CLI reads the clock when printing the rejected Edit. The latest Task carries its earlier update time.",
  done: "The CLI reads the clock when printing the Done receipt, after the Task's completion time has been assigned.",
  quickAddRefused:
    "The CLI samples an independent clock when it renders the Quick add refusal.",
};

export const readInit = Schema.decodeUnknownOption(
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

export const title = Schema.String.check(Schema.isPattern(/^[^-\s].*$/su));
export const profile = Schema.NonEmptyString;
export const taskArg = Schema.NullOr(Schema.NonEmptyString);
export const expected = [
  Schema.Literal("--expected-version"),
  Schema.String.check(Schema.isPattern(/^[1-9]\d*$/u)),
] as const;
export const format = [
  Schema.Literal("--profile"),
  profile,
  Schema.Literal("--format"),
  Schema.Literal("json"),
] as const;
export const taskReceipt = Schema.decodeUnknownOption(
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

export const tagFlag = [Schema.Literal("--tag"), title] as const;
export const projectFlag = [Schema.Literal("--project"), title] as const;
export const textFlag = [Schema.Literal("--text"), title] as const;
export const dueFlag = [
  Schema.Literal("--due"),
  Schema.Literal("2026-11-21"),
] as const;
export const priorityFlag = [
  Schema.Literal("--priority"),
  Schema.Literals(["P1", "P4"]),
] as const;
export const searchReceipt = Schema.decodeUnknownOption(
  Schema.Struct({
    output: Schema.Literal("json"),
    argv: Schema.Union([
      Schema.Tuple([
        Schema.Literal("add"),
        title,
        ...priorityFlag,
        ...tagFlag,
        ...format,
      ]),
      Schema.Tuple([
        Schema.Literal("add"),
        title,
        Schema.Literal("--desc"),
        title,
        ...priorityFlag,
        ...tagFlag,
        ...projectFlag,
        ...dueFlag,
        ...format,
      ]),
      Schema.Tuple([Schema.Literal("list"), ...textFlag, ...format]),
      Schema.Tuple([
        Schema.Literal("list"),
        ...projectFlag,
        Schema.Literal("--tag"),
        Schema.Literal(" OPS "),
        ...dueFlag,
        ...textFlag,
        ...format,
      ]),
    ]),
  }),
);

export function cliTaskReceipt(step: ScenarioStep, scenarioId?: string) {
  if (
    step.surface !== "cli" ||
    step.bindings?.some(({ inputPath }) => inputPath !== "/argv/1")
  )
    return undefined;
  const input = taskReceipt(step.input);
  if (input._tag !== "Some") {
    if (scenarioId === "cli-m53-quick-add" && !step.bindings?.length) {
      const exitCode = quickAddReceiptExit(step);
      if (exitCode === 0 && expectsValue(step, "/exitCode", 0)) return "add";
      if (
        exitCode === 2 &&
        expectsValue(step, "/exitCode", 2) &&
        expectsValue(step, "/output/value/code", "invalid_args")
      )
        return "quickAddRefused";
    }
    if (
      scenarioId === "m52-cli-legacy-search" &&
      !step.bindings?.length &&
      expectsValue(step, "/exitCode", 0)
    ) {
      const search = searchReceipt(step.input);
      if (search._tag === "Some") return search.value.argv[0];
    }
    return undefined;
  }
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

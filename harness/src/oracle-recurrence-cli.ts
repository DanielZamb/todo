import { isDeepStrictEqual } from "node:util";
import type { ScenarioStep } from "./scenario.ts";

export const setRecurrenceScenario = "cli-m54-set-recurrence";

const recurrence =
  '{"dtstart":{"kind":"date","date":"2026-04-01"},"rrule":"FREQ=DAILY;COUNT=2","exdate":[]}';
const commands = [
  ["add", ["add", "Attach me"]],
  ["history-anchor", ["history", null]],
  [
    "attach",
    [
      "edit",
      null,
      "--expected-version",
      "1",
      "--title",
      "Attach via CLI",
      "--recurrence",
      recurrence,
    ],
  ],
  ["detach", ["edit", null, "--expected-version", "2", "--recurrence", ""]],
  [
    "repeat-detach",
    ["edit", null, "--expected-version", "3", "--recurrence", ""],
  ],
  ["done", ["done", null, "--expected-version", "4"]],
  ["history", ["history", null]],
] as const;

const routing = ["--profile", "m54-cli", "--format", "json"];
const task = "/output/value/task";
const selected = [{ inputPath: "/argv/1", step: "add", path: `${task}/id` }];

export function matchesSetRecurrenceStep(step: ScenarioStep) {
  const command = commands.find(([id]) => id === step.id);
  return (
    command !== undefined &&
    step.surface === "cli" &&
    isDeepStrictEqual(step.input, {
      argv: [...command[1], ...routing],
      output: "json",
    }) &&
    isDeepStrictEqual(step.bindings ?? [], step.id === "add" ? [] : selected) &&
    step.expect.some(
      (check) =>
        check.path === "/exitCode" && "value" in check && check.value === 0,
    )
  );
}

export function setRecurrenceCaptureType(id: string, path: string) {
  if (id === "history-anchor" && path === "/output/value/entries/0/actor")
    return "actor";
  if (id === "add") {
    if (path === `${task}/id`) return "uuid";
    if (path === `${task}/created_at`) return "instant";
  }
  if (
    id === "attach" &&
    (path === `${task}/series_id` || path === `${task}/occurrence/id`)
  )
    return "uuid";
  if (
    ["attach", "detach", "repeat-detach", "done"].includes(id) &&
    path === `${task}/updated_at`
  )
    return "instant";
  return undefined;
}

export function setRecurrenceEquality(id: string, path: string, from: string) {
  return (
    (id === "add" &&
      path === `${task}/updated_at` &&
      from === `${task}/created_at`) ||
    (id === "attach" &&
      path === `${task}/occurrence/series_id` &&
      from === `${task}/series_id`) ||
    (id === "done" &&
      path === `${task}/completed_at` &&
      from === `${task}/updated_at`)
  );
}

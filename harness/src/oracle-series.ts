import { bindsSelector, matchesHttpOperation } from "./oracle-operation.ts";
import type { ScenarioStep } from "./scenario.ts";

export const occurrenceScenario = "http-m54-series-occurrences";
const tasks = ["profiles", null, "tasks"] as const;
const routes = {
  "create-series": ["POST", ["profiles", null, "series"]],
  "edit-series": ["PATCH", [...tasks, null, "series"]],
  "skip-occurrence": ["POST", [...tasks, null, "skip"]],
  "list-open": ["GET", tasks],
} as const;
type Operation = keyof typeof routes;

export const occurrenceVersions = [
  ["create-series", "http.task-version.tasks-createseries.200.body", "/body"],
  ["edit-series", "http.task-version.tasks-editseries.200.body", "/body"],
  [
    "skip-occurrence",
    "http.task-version.tasks-skipoccurrence.200.body",
    "/body",
  ],
  ["list-open", "http.task-version.tasks-list.200.item", "/body/0"],
] as const;

export function matchesOccurrenceOperation(
  step: ScenarioStep,
  operation: Operation,
) {
  const [method, path] = routes[operation];
  const { input } = step;
  if (
    !matchesHttpOperation(step, method, path) ||
    typeof input !== "object" ||
    !input ||
    !("kind" in input) ||
    input.kind !== "request" ||
    step.bindings?.some(({ inputPath }) => inputPath === "/segments")
  )
    return false;
  if (operation !== "list-open") return true;
  if (
    !("segments" in input) ||
    !("query" in input) ||
    !input.query ||
    typeof input.query !== "object" ||
    bindsSelector(step, "/query")
  )
    return false;
  return (
    Object.keys(input.query).length === 1 &&
    "status" in input.query &&
    input.query.status === "open"
  );
}

export function isOccurrenceStep(
  scenario: string,
  step: ScenarioStep,
  operation: Operation,
) {
  return (
    scenario === occurrenceScenario &&
    step.id === operation &&
    matchesOccurrenceOperation(step, operation) &&
    step.expect.some(
      (check) =>
        check.path === "/status" && "value" in check && check.value === 200,
    )
  );
}

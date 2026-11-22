import { expect, it } from "@effect/vitest";
import { interactionBudgets } from "@todo/profiler";
import { createdTask } from "./intent-created.ts";
import { ordering } from "./intent-ordering.ts";
import {
  oldScope,
  refusalAndLoss,
  replacement,
  terminal,
} from "./intent-recovery.ts";

for (const [name, run] of Object.entries({
  ordering,
  createdTask,
  replacement,
  refusalAndLoss,
  oldScope,
  terminal,
})) {
  it(name, () => run((actual, expected) => expect(actual).toEqual(expected)));
}

it("uses the existing Budgets for Intent submission and History recovery", () => {
  const keys = new Set([
    "I11 quickAdd",
    "I12 save",
    "I14 delete",
    "I15 openHistory",
    "C02 history",
    "C03 edit",
  ]);
  expect(
    interactionBudgets.flatMap(
      ({ inventory_id, subtype, endpoint, median_ms, p99_ms }) => {
        const key = `${inventory_id} ${subtype}`;
        return keys.has(key) ? [[key, endpoint, median_ms, p99_ms]] : [];
      },
    ),
  ).toEqual([
    ["I11 quickAdd", "rendered_result", 20, 300],
    ["I12 save", "rendered_result", 20, 300],
    ["I14 delete", "rendered_result", 20, 300],
    ["I15 openHistory", "rendered_result", 20, 300],
    ["C02 history", "stdout_drain", 20, 300],
    ["C03 edit", "stdout_drain", 20, 300],
  ]);
});

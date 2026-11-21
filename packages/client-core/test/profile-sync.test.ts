import { expect, it } from "@effect/vitest";
import { interactionBudgets } from "@todo/profiler";
import { syncCases } from "./sync-cases.ts";

for (const [name, run] of Object.entries(syncCases))
  it(name, () => run((actual, expected) => expect(actual).toEqual(expected)));

it("uses the existing Budgets for user-triggered Profile sync", () => {
  const inputs = new Set([
    "profileSwitch",
    "deleteProfile",
    "restoreSnapshot",
    "reconnect",
  ]);
  expect(
    interactionBudgets
      .filter(({ subtype }) => inputs.has(subtype))
      .map(({ inventory_id, subtype, endpoint, median_ms, p99_ms }) => [
        inventory_id,
        subtype,
        endpoint,
        median_ms,
        p99_ms,
      ]),
  ).toEqual([
    ["I03", "profileSwitch", "rendered_result", 20, 300],
    ["I25", "deleteProfile", "rendered_result", 20, 300],
    ["I26", "restoreSnapshot", "rendered_result", 20, 300],
    ["I30", "reconnect", "rendered_result", 20, 300],
  ]);
});

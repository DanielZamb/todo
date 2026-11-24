import { expect, it } from "@effect/vitest";
import { interactionBudgets } from "@todo/profiler";
import {
  drillInteraction,
  editInteraction,
  seriesInteraction,
} from "./task-editor-interactions.ts";

const budget = (inventory_id: string, subtype: string) => ({
  inventory_id,
  subtype,
  endpoint: "rendered_result",
  median_ms: 20,
  p99_ms: 300,
});

it("starts the Compact drill as I08 openField and fieldBack", () => {
  expect(drillInteraction).toEqual({
    open: { inventory_id: "I08", subtype: "openField" },
    back: { inventory_id: "I08", subtype: "fieldBack" },
  });
});

it("starts each draft edit as its I09 subtype", () => {
  expect(editInteraction).toEqual({
    title: { inventory_id: "I09", subtype: "editTitle" },
    description: { inventory_id: "I09", subtype: "editDescription" },
    priority: { inventory_id: "I09", subtype: "editPriority" },
    energy: { inventory_id: "I09", subtype: "editEnergy" },
  });
});

it("has a 20 ms median and 300 ms p99 Budget row at the rendered result for each", () => {
  const used = [
    ...Object.values(drillInteraction),
    ...Object.values(editInteraction),
  ];
  expect(
    used.map(({ inventory_id, subtype }) =>
      interactionBudgets.find(
        (row) => row.inventory_id === inventory_id && row.subtype === subtype,
      ),
    ),
  ).toEqual([
    budget("I08", "openField"),
    budget("I08", "fieldBack"),
    budget("I09", "editTitle"),
    budget("I09", "editDescription"),
    budget("I09", "editPriority"),
    budget("I09", "editEnergy"),
  ]);
});

it("starts the Series dialog's Interactions as I17, each with a Budget row", () => {
  expect(
    Object.values(seriesInteraction).map(({ subtype }) => subtype),
  ).toEqual([
    "openSeries",
    "editRule",
    "editWeekdays",
    "editTimeZone",
    "editExclusions",
    "initialDependencies",
    "createSeries",
    "saveSeries",
    "skipOccurrence",
    "closeSeries",
  ]);
  expect(
    Object.values(seriesInteraction).map(({ inventory_id, subtype }) =>
      interactionBudgets.find(
        (row) => row.inventory_id === inventory_id && row.subtype === subtype,
      ),
    ),
  ).toEqual(
    [
      "openSeries",
      "editRule",
      "editWeekdays",
      "editTimeZone",
      "editExclusions",
      "initialDependencies",
      "createSeries",
      "saveSeries",
      "skipOccurrence",
      "closeSeries",
    ].map((subtype) => budget("I17", subtype)),
  );
});

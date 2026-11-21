import { expect, it } from "@effect/vitest";
import { deriveProfile, type ProfileProjection } from "../src/index.ts";
import { at, cut, diamond, edge, task } from "./fixtures.ts";

const graphValues = ({ graph }: ProfileProjection) =>
  graph.map(
    ({ task_id, ready, blocked, open_blocker_count, remaining_energy }) => [
      task_id,
      ready,
      blocked,
      open_blocker_count,
      remaining_energy.energy,
      remaining_energy.unweighted,
    ],
  );

it("counts direct unresolved blockers and distinct ancestors of a diamond", () => {
  const before = deriveProfile(diamond);
  expect(graphValues(before)).toEqual([
    ["A", true, false, 0, 1, 0],
    ["B", false, true, 1, 3, 0],
    ["C", false, true, 1, 4, 0],
    ["D", false, true, 2, 10, 0],
  ]);
  const after = deriveProfile({
    ...diamond,
    tasks: diamond.tasks.map((row) =>
      row.id === "A"
        ? task("A", { energy: 1, status: "done", completed_at: at, version: 2 })
        : row,
    ),
  });
  expect(graphValues(after)).toEqual([
    ["A", false, false, 0, 0, 0],
    ["B", true, false, 0, 2, 0],
    ["C", true, false, 0, 3, 0],
    ["D", false, true, 2, 9, 0],
  ]);
  expect(after.tasks.map(({ id, version }) => [id, version])).toEqual([
    ["D", 1],
    ["A", 2],
    ["B", 1],
    ["C", 1],
  ]);
});

it("cuts ancestors at cancelled Tasks and reports their direct blockers", () => {
  const result = deriveProfile({
    ...diamond,
    tasks: [
      task("D", { energy: 4 }),
      task("C", { energy: 3, status: "cancelled" }),
      task("B", { energy: 2, status: "cancelled" }),
      task("A"),
      task("E"),
    ],
    dependencies: [...diamond.dependencies, edge("E", "A")],
  });
  expect(graphValues(result)).toEqual([
    ["A", true, false, 0, 0, 1],
    ["B", false, false, 1, 0, 0],
    ["C", false, false, 1, 0, 0],
    ["D", true, false, 0, 4, 0],
    ["E", false, true, 1, 0, 2],
  ]);
  expect(result.catalog.lightest_first).toEqual(["A", "B", "C", "E", "D"]);
});

it("rejects a committed cycle even when it crosses a cancelled Task", () => {
  expect(() =>
    deriveProfile(
      cut({
        tasks: [task("A"), task("B", { status: "cancelled" })],
        dependencies: [edge("A", "B"), edge("B", "A")],
      }),
    ),
  ).toThrow("Committed Dependencies contain a cycle");
});

it("orders all Tasks topologically, using Remaining energy for Lightest first", () => {
  const { catalog } = deriveProfile(
    cut({
      tasks: [
        task("D", { energy: 1 }),
        task("C", { priority: "P1", energy: 4 }),
        task("R", { priority: "P4", energy: 2 }),
        task("U", { priority: "P3" }),
        task("B", { energy: 1 }),
        task("A", { priority: "P1", energy: 4 }),
      ],
      dependencies: [
        edge("D", "R"),
        edge("C", "R"),
        edge("R", "U"),
        edge("R", "B"),
        edge("R", "A"),
      ],
    }),
  );
  expect(catalog.dependency_order).toEqual(["A", "B", "U", "R", "C", "D"]);
  expect(catalog.lightest_first).toEqual(["U", "B", "A", "R", "D", "C"]);
});

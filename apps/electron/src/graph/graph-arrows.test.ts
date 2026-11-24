import { expect, it } from "@effect/vitest";
import { arrowTarget, edgeTarget, isArrow } from "./graph-arrows.ts";
import { diamond, graphOf, id } from "./graph-fixture.ts";
import { layout } from "./graph-layout.ts";
import { openStage, showWhole, visibleIds } from "./graph-stage-state.ts";

const { report } = graphOf(diamond.tasks, diamond.waits, "top");
const near = layout(report, visibleIds(openStage(id("top")), report));
const whole = layout(
  report,
  visibleIds(showWhole(openStage(id("top")), true), report),
);

const go = (graph: typeof near, from: string, ...keys: readonly string[]) =>
  keys.map((key) => arrowTarget(graph, id(from), key as never));

it("moves to blockers on the left and dependents on the right", () => {
  expect(go(near, "top", "ArrowRight", "ArrowLeft")).toEqual(["tail", "left"]);
  expect(go(near, "tail", "ArrowLeft")).toEqual(["top"]);
  expect(go(near, "left", "ArrowRight")).toEqual(["top"]);
  expect(go(near, "right", "ArrowRight")).toEqual(["top"]);
  expect(go(whole, "base", "ArrowRight")).toEqual(["left"]);
});

it("goes up and down between the Tasks of a column, and stops at the first and the last", () => {
  expect(go(near, "left", "ArrowDown", "ArrowUp")).toEqual([
    "right",
    undefined,
  ]);
  expect(go(near, "right", "ArrowUp", "ArrowDown")).toEqual([
    "left",
    undefined,
  ]);
  expect(go(whole, "left", "ArrowDown")).toEqual(["right"]);
});

it("stays where it is when nothing lies that way", () => {
  expect(go(near, "tail", "ArrowRight", "ArrowUp", "ArrowDown")).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
  expect(go(whole, "base", "ArrowLeft", "ArrowUp", "ArrowDown")).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
  expect(go(near, "nobody", "ArrowRight")).toEqual([undefined]);
});

it("keeps Up and Down in the column and Left and Right to the columns on that side", () => {
  expect(go(near, "top", "ArrowUp", "ArrowDown")).toEqual([
    undefined,
    undefined,
  ]);
  expect(go(near, "tail", "ArrowUp", "ArrowDown")).toEqual([
    undefined,
    undefined,
  ]);
  expect(go(near, "left", "ArrowRight")).toEqual(["top"]);
  expect(go(whole, "tail", "ArrowLeft")).toEqual(["top"]);
  expect(go(whole, "right", "ArrowLeft")).toEqual(["base"]);
});

it("takes the first Task of a column on a tie, when two lie equally far to the side", () => {
  expect(go(near, "top", "ArrowLeft")).toEqual(["left"]);
  expect(go(whole, "top", "ArrowLeft")).toEqual(["left"]);
});

it("knows the four arrows, and Home and End go to the first and last Task drawn", () => {
  expect(
    ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].every(isArrow),
  ).toBe(true);
  expect(["Home", "Enter", "a", "ArrowLeftt"].some(isArrow)).toBe(false);
  expect(edgeTarget(near, "Home")).toBe("left");
  expect(edgeTarget(near, "End")).toBe("tail");
  expect(edgeTarget(whole, "Home")).toBe("base");
  expect(edgeTarget(layout(report, []), "Home")).toBeUndefined();
});

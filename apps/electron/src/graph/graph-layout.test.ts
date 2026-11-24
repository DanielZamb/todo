import { expect, it } from "@effect/vitest";
import { diamond, graphOf, id, task } from "./graph-fixture.ts";
import { layout, node } from "./graph-layout.ts";
import { openStage, showWhole, visibleIds } from "./graph-stage-state.ts";

const report = (root: string) =>
  graphOf(diamond.tasks, diamond.waits, root).report;
const at = (graph: ReturnType<typeof layout>) =>
  Object.fromEntries(
    graph.nodes.map((placed) => [placed.id, [placed.x, placed.y]]),
  );
const names = (ids: readonly string[]) => ids.map(id);

it("sizes a node 220 by 56 with gaps of 72 and 24", () => {
  expect(node).toEqual({ width: 220, height: 56, gapX: 72, gapY: 24 });
});

it("lays out nothing for nothing, and one node at the origin", () => {
  expect(layout(report("top"), [])).toEqual({
    nodes: [],
    curves: [],
    width: 0,
    height: 0,
  });
  const lone = layout(report("side"), names(["side"]));
  expect(lone).toEqual({
    nodes: [{ id: "side", column: 0, row: 0, x: 0, y: 0 }],
    curves: [],
    width: 220,
    height: 56,
  });
});

it("puts a chain in a row, a column for each Task, with a short curve between", () => {
  const { report: chain } = graphOf(
    [task("a"), task("b"), task("c")],
    [
      ["b", "a"],
      ["c", "b"],
    ],
    "b",
  );
  const graph = layout(chain, names(["a", "b", "c"]));
  expect(at(graph)).toEqual({ a: [0, 0], b: [292, 0], c: [584, 0] });
  expect(graph.curves).toEqual([
    {
      blocker: "a",
      dependent: "b",
      path: "M 220 28 C 256 28, 256 28, 292 28",
    },
    {
      blocker: "b",
      dependent: "c",
      path: "M 512 28 C 548 28, 548 28, 584 28",
    },
  ]);
  expect([graph.width, graph.height]).toEqual([804, 56]);
});

it("draws a Task and its neighbours with the blockers to the left, the dependents to the right and a lone column centered", () => {
  const ids = visibleIds(openStage(id("top")), report("top"));
  const graph = layout(report("top"), ids);
  expect(at(graph)).toEqual({
    left: [0, 0],
    right: [0, 80],
    top: [292, 40],
    tail: [584, 40],
  });
  expect(
    graph.curves.map(({ blocker, dependent, path }) => [
      blocker,
      dependent,
      path,
    ]),
  ).toEqual([
    ["top", "tail", "M 512 68 C 548 68, 548 68, 584 68"],
    ["left", "top", "M 220 28 C 256 28, 256 68, 292 68"],
    ["right", "top", "M 220 108 C 256 108, 256 68, 292 68"],
  ]);
  expect([graph.width, graph.height]).toEqual([804, 136]);
});

it("draws the whole graph in four columns", () => {
  const ids = visibleIds(showWhole(openStage(id("top")), true), report("top"));
  const graph = layout(report("top"), ids);
  expect(at(graph)).toEqual({
    base: [0, 40],
    left: [292, 0],
    right: [292, 80],
    top: [584, 40],
    tail: [876, 40],
  });
  expect([graph.width, graph.height]).toEqual([1096, 136]);
});

it("swaps a column's order to take out a crossing the topological order leaves", () => {
  const { report: crossing } = graphOf(
    [task("s1"), task("s2"), task("d1"), task("d2"), task("z")],
    [
      ["d1", "s2"],
      ["d2", "s1"],
      ["z", "d1"],
      ["z", "d2"],
    ],
    "z",
  );
  const graph = layout(crossing, names(["s1", "s2", "d1", "d2", "z"]));
  expect(at(graph)).toEqual({
    s1: [0, 0],
    s2: [0, 80],
    d2: [292, 0],
    d1: [292, 80],
    z: [584, 40],
  });
  expect(graph.nodes.map((placed) => placed.id)).toEqual([
    "s1",
    "s2",
    "d1",
    "d2",
    "z",
  ]);
});

it("lets the Tasks that wait on a column order it, when the column before them is what leaves a crossing", () => {
  const { report: crossing } = graphOf(
    [task("s1"), task("s2"), task("s3"), task("p"), task("q"), task("w")],
    [
      ["p", "s1"],
      ["p", "s3"],
      ["q", "s2"],
      ["w", "p"],
      ["w", "q"],
    ],
    "w",
  );
  const graph = layout(crossing, names(["s1", "s2", "s3", "p", "q", "w"]));
  expect(at(graph)).toEqual({
    s1: [0, 0],
    s3: [0, 80],
    s2: [0, 160],
    p: [292, 40],
    q: [292, 120],
    w: [584, 80],
  });
});

it("drops edges outside the visible set and puts a Task beyond an unshown node in the column after what is shown", () => {
  const ids = names(["base", "top", "tail"]);
  const graph = layout(report("top"), ids);
  expect(at(graph)).toEqual({
    base: [0, 0],
    top: [0, 0].length === 0 ? [0, 0] : [0, 80],
    tail: [292, 40],
  });
  expect(graph.curves.map((c) => [c.blocker, c.dependent])).toEqual([
    ["top", "tail"],
  ]);
});

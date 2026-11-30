import { expect, it } from "@effect/vitest";
import type { Task } from "../tasks/commands.ts";
import { diamond, graphOf, id, task } from "./graph-fixture.ts";
import {
  chainSummary,
  chips,
  countTasks,
  graphFlowStory,
  nodeName,
  nodeSignal,
  panelLists,
  previewStatus,
  relation,
  sectionFlowCue,
  shapeLabel,
} from "./graph-presentation.ts";

const finished = (name: string, status: "done" | "cancelled", energy = 2) =>
  task(name, {
    status,
    energy,
    completed_at: "2026-11-21T00:00:00Z" as Task["updated_at"],
  });
const report = (root: string) =>
  graphOf(diamond.tasks, diamond.waits, root).report;

it("counts Tasks", () => {
  expect([0, 1, 2, 5].map(countTasks)).toEqual([
    "0 Tasks",
    "1 Task",
    "2 Tasks",
    "5 Tasks",
  ]);
});

it("marks each node as closed, blocked or ready", () => {
  const { report } = graphOf(
    [
      finished("base", "done", 1),
      task("left", { energy: 3 }),
      finished("right", "cancelled"),
      task("top", { energy: 4 }),
      task("tail", { energy: null }),
    ],
    diamond.waits,
    "top",
  );
  expect(
    Object.fromEntries(
      report.nodes.map((node) => [node.task.id, nodeSignal(node)]),
    ),
  ).toEqual({
    base: "done",
    left: "ready",
    right: "cancelled",
    top: "blocked",
    tail: "blocked",
  });
});

it("names a node by its title, priority, Energy and signal", () => {
  expect(report("top").nodes.map(nodeName)).toEqual([
    "base, P1, Energy 1, ready",
    "left, P1, Energy 3, blocked",
    "right, P1, Energy 2, blocked",
    "top, P1, Energy 4, blocked",
    "tail, P1, blocked",
  ]);
  const [old] = graphOf([finished("old", "done")], [], "old").report.nodes;
  expect(old && nodeName(old)).toBe("old, P1, Energy 2, done");
});

it("says a Task's Status, or whether it is Blocked or Ready", () => {
  const open = report("top").nodes;
  expect(open.map((node) => [node.task.id, previewStatus(node)])).toEqual([
    ["base", "Ready"],
    ["left", "Blocked"],
    ["right", "Blocked"],
    ["top", "Blocked"],
    ["tail", "Blocked"],
  ]);
  const [snoozed] = graphOf([task("nap", { status: "snoozed" })], [], "nap")
    .report.nodes;
  const [done] = graphOf([finished("old", "done")], [], "old").report.nodes;
  expect([snoozed, done].map((node) => node && previewStatus(node))).toEqual([
    "snoozed",
    "done",
  ]);
  const [lone] = report("top").nodes;
  expect(
    previewStatus({ ...lone, ready: false, blocked: false } as never),
  ).toBe("Open");
});

it("names the shape of the graph", () => {
  const shape = (names: string[], waits: [string, string][], root: string) =>
    shapeLabel(
      graphOf(
        names.map((name) => task(name)),
        waits,
        root,
      ).report,
    );
  expect(shape(["a"], [], "a")).toBe("Single Task");
  expect(
    shape(
      ["a", "b", "c"],
      [
        ["b", "a"],
        ["c", "b"],
      ],
      "b",
    ),
  ).toBe("Chain");
  expect(
    shape(
      ["a", "b", "c"],
      [
        ["c", "a"],
        ["c", "b"],
      ],
      "c",
    ),
  ).toBe("converging tree");
  expect(
    shape(
      ["a", "b", "c"],
      [
        ["b", "a"],
        ["c", "a"],
      ],
      "a",
    ),
  ).toBe("diverging tree");
  expect(shapeLabel(report("top"))).toBe("DAG");
});

it("says how each Task stands to the root", () => {
  const stand = (root: string) =>
    Object.fromEntries(
      report(root).nodes.map((node) => [
        node.task.id,
        relation(report(root), id(root), node.task.id),
      ]),
    );
  expect(stand("top")).toEqual({
    base: "Further up the chain",
    left: "This Task waits on it",
    right: "This Task waits on it",
    top: "This Task",
    tail: "It waits on this Task",
  });
  expect(stand("left")).toEqual({
    base: "This Task waits on it",
    left: "This Task",
    right: "In this graph",
    top: "It waits on this Task",
    tail: "Further down the chain",
  });
});

it("draws the root's chips using blocked tone rather than warning", () => {
  expect(chips(report("top"))).toEqual([
    {
      kind: "state",
      label: "Blocked",
      title: "Open Tasks block this one",
      tone: "blocked",
    },
    {
      kind: "waiting",
      label: "waiting on",
      count: 2,
      title: "Tasks this one waits on",
      tone: "waiting",
    },
    {
      kind: "unblocks",
      label: "unblocks",
      count: 1,
      title: "Tasks that wait on this one",
      tone: "unblocks",
    },
    {
      kind: "energy",
      label: "Energy left",
      count: 10,
      title: "Energy left in this Task and everything it waits on",
      steps: 2,
      tone: "energy",
    },
    {
      kind: "shape",
      label: "DAG",
      title: "The shape of these Dependencies",
      tone: "quiet",
    },
  ]);
  expect(chips(report("base"))[0]).toMatchObject({
    label: "Ready",
    tone: "primary",
  });
  const unweighted = graphOf(
    [task("bare", { energy: null }), task("waiter", { energy: 1 })],
    [["waiter", "bare"]],
    "waiter",
  ).report;
  expect(chips(unweighted).find((c) => c.kind === "energy")?.label).toBe(
    "Energy left · 1 unweighted",
  );
  expect(
    chainSummary(
      report("top"),
      graphOf(diamond.tasks, diamond.waits, "top").chain,
    ),
  ).toEqual({
    heading: "Longest chain · 4",
    caption: "9 Energy from the first Task to the last. Highlighted in purple.",
  });
  expect(chainSummary(report("top"), [id("top")])).toBeUndefined();
});

it("splits the panel lists into main workflow sections and details", () => {
  const { main, details } = panelLists(report("top"));
  expect(main.map((l) => [l.key, l.ids])).toEqual([
    ["lightest-next", ["base"]],
    ["depends-on", ["left", "right"]],
    ["blocks", ["tail"]],
  ]);
  expect(details.map((l) => [l.key, l.ids])).toEqual([
    ["starts-at", ["base"]],
    ["ends-at", ["tail"]],
    ["ancestors", ["base", "left", "right"]],
    ["descendants", ["tail"]],
  ]);
});

it("summarizes blocker-to-unlock flow stories and section flow cues cleanly", () => {
  expect(graphFlowStory(report("top"))).toEqual({
    stateLabel: "Blocked",
    stateTone: "blocked",
    openBlockers: 2,
    totalBlockers: 2,
    unlocksCount: 1,
    readyNextCount: 1,
    blockersLabel: "2 open",
    unlocksLabel: "1 Task",
    narrative:
      "Blocked by 2 open Dependencies; finishing it unlocks 1 Task. 1 ready step can start now.",
  });

  expect(graphFlowStory(report("base"))).toEqual({
    stateLabel: "Ready",
    stateTone: "ready",
    openBlockers: 0,
    totalBlockers: 0,
    unlocksCount: 2,
    readyNextCount: 1,
    blockersLabel: "0 open",
    unlocksLabel: "2 Tasks",
    narrative: "Ready now and unlocks 2 Tasks.",
  });

  expect(graphFlowStory(report("side"))).toEqual({
    stateLabel: "Ready",
    stateTone: "ready",
    openBlockers: 0,
    totalBlockers: 0,
    unlocksCount: 0,
    readyNextCount: 1,
    blockersLabel: "0 open",
    unlocksLabel: "0 Tasks",
    narrative: "Ready now with no direct blockers or downstream Tasks.",
  });

  const closedReport = graphOf(
    [finished("doneRoot", "done"), task("waiter")],
    [["waiter", "doneRoot"]],
    "doneRoot",
  ).report;
  expect(graphFlowStory(closedReport)).toMatchObject({
    stateLabel: "Closed",
    stateTone: "closed",
    unlocksCount: 1,
    narrative: "Closed (done); 1 downstream Task linked.",
  });

  expect(sectionFlowCue("lightest-next")).toEqual({
    label: "Start here",
    flow: "ready",
  });
  expect(sectionFlowCue("depends-on")).toEqual({
    label: "Upstream",
    flow: "upstream",
  });
  expect(sectionFlowCue("blocks")).toEqual({
    label: "Downstream",
    flow: "downstream",
  });
  expect(sectionFlowCue("ancestors")).toBeUndefined();
});

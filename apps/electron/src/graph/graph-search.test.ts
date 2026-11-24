import { expect, it } from "@effect/vitest";
import type { Task } from "../tasks/commands.ts";
import { graphOf, id, task } from "./graph-fixture.ts";

type Id = Task["id"];

import { panelLists } from "./graph-presentation.ts";
import {
  evaluateGraphSearch,
  filterGraphPanelLists,
  filterGraphTaskIds,
  GRAPH_LIST_EMPTY,
  GRAPH_SEARCH_EMPTY,
  GRAPH_SEARCH_THRESHOLD,
  graphListEmptyMessage,
  handleGraphSearchKeyDown,
  isGraphSearchActive,
  matchesForGraphTask,
  shouldShowGraphSearch,
} from "./graph-search.ts";
import { openStage, visibleIds } from "./graph-stage-state.ts";

function buildTwelveNodeFixture() {
  // hub waits on 5 blockers (b1..b5), blocks 4 dependents (d1..d4), and d4 waits on chain tail -> 12 nodes total.
  const tasks = [
    task("hub", { title: "Hub coordinator", energy: 2 }),
    task("b1", {
      title: "Walk Straße",
      energy: 1,
      description: "Daily route check",
    }),
    task("b2", {
      title: "Visit Cafe\u0301",
      energy: 2,
      description: "Pick up fresh beans",
    }),
    task("b3", {
      title: "Implementation notes",
      energy: 3,
      description: "Review draft notes",
    }),
    task("b4", {
      title: "Weekend chore",
      energy: 4,
      description: "Replace broken hinge before winter",
    }),
    task("b5", {
      title: "Release checklist",
      energy: 5,
      description: null,
    }),
    task("d1", {
      title: "Publish launch guide",
      energy: 2,
      description: null,
    }),
    task("d2", {
      title: "Audit dependencies draft",
      energy: 1,
      description: null,
    }),
    task("d3", {
      title: "Ship alpha release",
      energy: 3,
      description: null,
    }),
    task("d4", {
      title: "Archive older branch",
      energy: 2,
      description: null,
    }),
    task("tail", {
      title: "Verify final smoke release",
      energy: 1,
      description: null,
    }),
  ];
  const waits: readonly (readonly [string, string])[] = [
    ["hub", "b1"],
    ["hub", "b2"],
    ["hub", "b3"],
    ["hub", "b4"],
    ["hub", "b5"],
    ["d1", "hub"],
    ["d2", "hub"],
    ["d3", "hub"],
    ["d4", "hub"],
    ["tail", "d4"],
  ];
  return graphOf(tasks, waits, "hub");
}

it("shows graph search strictly when more than 10 Tasks are drawn and suppresses filtering at <= 10", () => {
  expect(GRAPH_SEARCH_THRESHOLD).toBe(10);
  expect(shouldShowGraphSearch(0)).toBe(false);
  expect(shouldShowGraphSearch(10)).toBe(false);
  expect(shouldShowGraphSearch(11)).toBe(true);

  const { report } = buildTwelveNodeFixture();
  const visibleTen = visibleIds(openStage(id("hub")), report);
  expect(visibleTen).toHaveLength(10);

  // Even with a query string set, <= 10 drawn Tasks keeps search inactive and leaves every list intact.
  const inactiveAtTen = evaluateGraphSearch(
    report.nodes,
    visibleTen.length,
    "release",
  );
  expect(isGraphSearchActive(inactiveAtTen)).toBe(false);
  expect(filterGraphTaskIds(visibleTen, inactiveAtTen)).toEqual(visibleTen);

  const overviewAll = report.topological_order;
  expect(overviewAll).toHaveLength(11);
  const activeAtEleven = evaluateGraphSearch(
    report.nodes,
    overviewAll.length,
    "release",
  );
  expect(isGraphSearchActive(activeAtEleven)).toBe(true);
  expect(filterGraphTaskIds(overviewAll, activeAtEleven)).toEqual([
    "b5",
    "d3",
    "tail",
  ]);
});

it("filters every panel list uniformly via @todo/client-core and handles cleared, exclusion, description, and too-broad queries", () => {
  const { report } = buildTwelveNodeFixture();
  const drawn = report.topological_order;
  const lists = panelLists(report);
  const allLists = [...lists.main, ...lists.details];

  // 1. Active title query ("release") filters every panel list including "What you can do now" and returns UTF-16 ranges.
  const rel = evaluateGraphSearch(report.nodes, drawn.length, "release");
  expect(isGraphSearchActive(rel)).toBe(true);
  const filteredMain = filterGraphPanelLists(lists.main, rel);
  expect(filteredMain.map((l) => [l.key, l.originalCount, l.ids])).toEqual([
    ["lightest-next", 5, ["b5"]],
    ["depends-on", 5, ["b5"]],
    ["blocks", 4, ["d3"]],
  ]);
  const filteredDetails = filterGraphPanelLists(lists.details, rel);
  expect(filteredDetails.map((l) => [l.key, l.originalCount, l.ids])).toEqual([
    ["starts-at", 5, ["b5"]],
    ["ends-at", 4, ["d3", "tail"]],
    ["ancestors", 5, ["b5"]],
    ["descendants", 5, ["d3", "tail"]],
  ]);
  expect(matchesForGraphTask(rel, id("b5"))).toEqual([
    { field: "title", start: 0, end: 7 },
  ]);
  expect(matchesForGraphTask(rel, id("b1"))).toBeUndefined();

  // 2. Description-only match keeps the Task and exposes description range.
  const hinge = evaluateGraphSearch(report.nodes, drawn.length, "hinge");
  expect(filterGraphTaskIds(drawn, hinge)).toEqual(["b4"]);
  expect(matchesForGraphTask(hinge, id("b4"))).toEqual([
    { field: "description", start: 15, end: 20 },
  ]);

  // 3. Unicode fold + typo tolerance ("cafe" and "implemntation").
  expect(
    filterGraphTaskIds(
      drawn,
      evaluateGraphSearch(report.nodes, drawn.length, "cafe"),
    ),
  ).toEqual(["b2"]);
  expect(
    filterGraphTaskIds(
      drawn,
      evaluateGraphSearch(report.nodes, drawn.length, "implemntation"),
    ),
  ).toEqual(["b3"]);

  // 4. Exclusion-only query keeps non-excluded Tasks and drops excluded Tasks.
  const excl = evaluateGraphSearch(report.nodes, drawn.length, "-draft");
  expect(isGraphSearchActive(excl)).toBe(true);
  const kept = filterGraphTaskIds(drawn, excl);
  expect(kept).not.toContain("b3" as Id);
  expect(kept).not.toContain("d2" as Id);
  expect(kept).toContain("b1" as Id);
  expect(matchesForGraphTask(excl, id("b1"))).toBeUndefined();

  // 5. Cleared / whitespace query restores every list without highlights.
  const cleared = evaluateGraphSearch(report.nodes, drawn.length, "   ");
  expect(isGraphSearchActive(cleared)).toBe(false);
  expect(
    filterGraphPanelLists(allLists, cleared).map((l) => [l.key, l.ids]),
  ).toEqual(allLists.map((l) => [l.key, l.ids]));

  // 6. SearchTooBroad keeps every list unfiltered and reports too_broad.
  const broad = evaluateGraphSearch(report.nodes, drawn.length, "release", {
    workLimit: 4,
  });
  expect(broad).toEqual({
    kind: "too_broad",
    query: "release",
    message:
      "Search is too broad. Narrow the search with a Project, Tag or Status filter, use fewer or shorter words, or quote a phrase.",
  });
  expect(isGraphSearchActive(broad)).toBe(false);
  expect(filterGraphTaskIds(drawn, broad)).toEqual(drawn);
});

it("distinguishes 'No matching Tasks' from 'None' and clears on Escape before closing the stage", () => {
  expect(GRAPH_SEARCH_EMPTY).toBe("No matching Tasks");
  expect(GRAPH_LIST_EMPTY).toBe("None");
  expect(graphListEmptyMessage(5, 2, true)).toBeUndefined();
  expect(graphListEmptyMessage(5, 0, true)).toBe("No matching Tasks");
  expect(graphListEmptyMessage(0, 0, true)).toBe("None");
  expect(graphListEmptyMessage(5, 0, false)).toBe("None");

  let prevented = 0;
  let stopped = 0;
  let query = "release";
  const ev = {
    key: "Escape",
    preventDefault: () => {
      prevented++;
    },
    stopPropagation: () => {
      stopped++;
    },
  };
  expect(
    handleGraphSearchKeyDown(ev, query, (next) => {
      query = next;
    }),
  ).toBe(true);
  expect(query).toBe("");
  expect([prevented, stopped]).toEqual([1, 1]);

  // Once empty, Escape returns false so the stage handler closes the graph.
  expect(
    handleGraphSearchKeyDown(ev, query, (next) => {
      query = next;
    }),
  ).toBe(false);
  expect([prevented, stopped]).toEqual([1, 1]);

  // Non-Escape key returns false even when non-empty.
  expect(
    handleGraphSearchKeyDown(
      { ...ev, key: "Enter" },
      "release",
      () => undefined,
    ),
  ).toBe(false);
});

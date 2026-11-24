import { expect, it } from "@effect/vitest";
import { cut, diamond, graphOf, id, task } from "./graph-fixture.ts";
import {
  cameraMoved,
  canToggleWhole,
  expand,
  focus,
  loadErrorFor,
  openStage,
  preview,
  reconcile,
  refits,
  resetCamera,
  resolveActiveGraph,
  showWhole,
  visibleIds,
} from "./graph-stage-state.ts";

const report = (root: string) =>
  graphOf(diamond.tasks, diamond.waits, root).report;
const top = report("top");
const names = (ids: readonly string[]) => [...ids];

it("opens on the root: previewed, focused, nothing expanded, the neighbours only, fitting", () => {
  expect(openStage(id("top"))).toEqual({
    root: "top",
    selected: "top",
    focused: "top",
    expanded: new Set(),
    overview: false,
    camera: "fit",
  });
});

it("draws the root and its direct blockers and dependents, in the report's order", () => {
  expect(names(visibleIds(openStage(id("top")), top))).toEqual([
    "left",
    "right",
    "top",
    "tail",
  ]);
  expect(names(visibleIds(openStage(id("base")), report("base")))).toEqual([
    "base",
    "left",
    "right",
  ]);
  expect(names(visibleIds(openStage(id("tail")), report("tail")))).toEqual([
    "top",
    "tail",
  ]);
});

it("draws the neighbours of an expanded Task too, and the whole graph in the overview", () => {
  const expanded = expand(openStage(id("top")), top, id("left"));
  expect(names(visibleIds(expanded, top))).toEqual([
    "base",
    "left",
    "right",
    "top",
    "tail",
  ]);
  expect(names(visibleIds(showWhole(openStage(id("top")), true), top))).toEqual(
    ["base", "left", "right", "top", "tail"],
  );
});

it("offers the whole graph while it shows more, and keeps the way back while it is shown", () => {
  expect(canToggleWhole(openStage(id("top")), top)).toBe(true);
  expect(canToggleWhole(openStage(id("left")), report("left"))).toBe(true);
  expect(canToggleWhole(openStage(id("side")), report("side"))).toBe(false);
  const star = graphOf(
    [task("r"), task("a"), task("b")],
    [
      ["r", "a"],
      ["b", "r"],
    ],
    "r",
  ).report;
  expect(canToggleWhole(openStage(id("r")), star)).toBe(false);
  expect(canToggleWhole(showWhole(openStage(id("r")), true), star)).toBe(true);
});

it("previews and focuses a Task of the graph, and ignores one that is not in it", () => {
  const opened = openStage(id("top"));
  const next = preview(opened, top, id("left"));
  expect(next).toMatchObject({ selected: "left", focused: "left" });
  expect(preview(opened, top, id("nobody"))).toBe(opened);
  expect(preview(next, top, id("left"))).toBe(next);
  expect(focus(opened, top, id("tail"))).toMatchObject({
    selected: "tail",
    focused: "tail",
  });
  expect(focus(opened, top, id("nobody"))).toBe(opened);
});

it("keeps the preview when the keyboard leaves the diagram", () => {
  const away = focus(preview(openStage(id("top")), top, id("left")), top, null);
  expect(away).toMatchObject({ selected: "left", focused: null });
  expect(focus(away, top, null)).toBe(away);
});

it("expands a Task of the graph once, and never one that is not", () => {
  const opened = openStage(id("top"));
  const next = expand(opened, top, id("left"));
  expect(next.expanded).toEqual(new Set(["left"]));
  expect(expand(next, top, id("left"))).toBe(next);
  expect(expand(opened, top, id("nobody"))).toBe(opened);
});

it("remembers the camera once it was moved, and refits only after Reset", () => {
  const opened = openStage(id("top"));
  expect(refits(opened)).toBe(true);
  const moved = cameraMoved(opened);
  expect(moved.camera).toBe("manual");
  expect(refits(moved)).toBe(false);
  const reset = resetCamera(focus(preview(moved, top, id("right")), top, null));
  expect(reset).toMatchObject({
    camera: "fit",
    selected: "right",
    focused: "right",
  });
});

it("preserves expanded, overview, camera, and surviving selection across SSE patches while falling back deleted nodes", () => {
  let state = expand(openStage(id("top")), top, id("left"));
  state = expand(state, top, id("tail"));
  state = preview(state, top, id("left"));
  state = showWhole(cameraMoved(state), true);
  expect(reconcile(state, top)).toBe(state);

  const shrunk = graphOf(
    diamond.tasks.filter((t) => t.id !== "left"),
    [
      ["right", "base"],
      ["top", "right"],
      ["tail", "top"],
    ],
    "top",
  ).report;
  const patched = reconcile(state, shrunk);
  expect(patched.selected).toBe("top");
  expect(patched.focused).toBe("top");
  expect(patched.expanded).toEqual(new Set(["tail"]));
  expect(patched.overview).toBe(true);
  expect(patched.camera).toBe("manual");

  expect(reconcile(state, null)).toEqual({
    ...openStage(id("top")),
    focused: null,
  });
});

it("reconciles HTTP GraphReport with live SSE snapshot patches and 404/error states", () => {
  const snap = cut(diamond.tasks, diamond.waits);
  const snapGraph = graphOf(diamond.tasks, diamond.waits, "top");
  const httpReport = report("top");
  const ready = resolveActiveGraph(
    {
      kind: "ready",
      root: id("top"),
      report: httpReport,
      tasksRef: snap.tasks,
      dependenciesRef: snap.dependencies,
    },
    snapGraph,
    snap,
    id("top"),
  );
  expect(ready?.report).toBe(httpReport);

  const nextSnap = {
    ...snap,
    tasks: new Map(snap.tasks),
  };
  const updatedSnapGraph = {
    report: report("top"),
    chain: snapGraph.chain,
  };
  const afterSse = resolveActiveGraph(
    {
      kind: "ready",
      root: id("top"),
      report: httpReport,
      tasksRef: snap.tasks,
      dependenciesRef: snap.dependencies,
    },
    updatedSnapGraph,
    nextSnap,
    id("top"),
  );
  expect(afterSse).toBe(updatedSnapGraph);

  expect(
    resolveActiveGraph(
      { kind: "not_found", root: id("top"), message: "Gone" },
      null,
      snap,
      id("top"),
    ),
  ).toBeNull();
  expect(
    loadErrorFor(
      { kind: "error", root: id("top"), message: "Failed" },
      id("top"),
    ),
  ).toBe("Failed");
});

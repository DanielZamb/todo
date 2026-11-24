import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createGraphCanvasHandle } from "./graph-canvas.ts";
import { diamond, graphOf, id, task } from "./graph-fixture.ts";
import { layout } from "./graph-layout.ts";
import {
  openStage,
  type StageState,
  showWhole,
  visibleIds,
} from "./graph-stage-state.ts";
import {
  type GraphStageActions,
  GraphStageView,
  type GraphStageViewProps,
} from "./graph-stage-view.tsx";

const none = () => undefined;
const actions: GraphStageActions = {
  close: none,
  openTask: none,
  showDependencies: none,
  editDependencies: undefined,
  focusNode: none,
  preview: none,
  activate: none,
  context: none,
  expand: none,
  toggleWhole: none,
  zoomIn: none,
  zoomOut: none,
  reset: none,
  retry: none,
  setDiagram: none,
  setMenuOpen: none,
  rowMenuOpen: none,
  copyMermaid: none,
  viewportMoved: none,
};

function draw(
  overrides: Partial<GraphStageViewProps> = {},
  state: StageState = openStage(id("top")),
) {
  const { report, chain } = graphOf(diamond.tasks, diamond.waits, "top");
  const visible = visibleIds(state, report);
  return renderToStaticMarkup(
    <GraphStageView
      report={report}
      chain={chain}
      layout={layout(report, visible)}
      visible={visible}
      state={state}
      rootTitle="top"
      compact={false}
      diagram
      online
      projects={new Map()}
      handle={createGraphCanvasHandle()}
      menuOpen={false}
      copied={false}
      actions={actions}
      {...overrides}
    />,
  );
}

it("draws header chips, diagram nodes on the longest chain, and the whole graph toggle", () => {
  const near = draw();
  expect(near).toContain("Blocked");
  expect(near).toContain('data-testid="dependency-graph-overview"');
  expect(near).toContain("Show the whole graph · 5 Tasks");
  expect(near).toContain("4 of 5 Tasks shown");
  expect(near.match(/data-graph-node/gu)).toHaveLength(4);
  expect(near).toContain("Longest chain · 4");
  const whole = draw({}, showWhole(openStage(id("top")), true));
  expect(whole).toContain("Show nearby Tasks");
  expect(whole).toContain("5 of 5 Tasks shown");
});

it("draws no toggle for a Task with no Dependencies, and one node", () => {
  const { report, chain } = graphOf(diamond.tasks, diamond.waits, "side");
  const state = openStage(id("side"));
  const html = renderToStaticMarkup(
    <GraphStageView
      report={report}
      chain={chain}
      layout={layout(report, visibleIds(state, report))}
      visible={visibleIds(state, report)}
      state={state}
      rootTitle="side"
      compact={false}
      diagram
      online
      projects={new Map()}
      handle={createGraphCanvasHandle()}
      menuOpen={false}
      copied={false}
      actions={actions}
    />,
  );
  expect(html).not.toContain("dependency-graph-overview");
  expect(html).toContain("1 of 1 Task shown");
  expect(html).toContain("Single Task");
  expect(html).not.toContain("Longest chain");
  expect(html.match(/data-graph-node/gu)).toHaveLength(1);
});

it("draws Compact as a List or a Diagram, never both", () => {
  const list = draw({ compact: true, diagram: false });
  expect(list).toContain('aria-label="Dependency view"');
  expect(list).toContain("dependency-graph-details");
  expect(list).not.toContain("Task Dependency diagram");
  const diagram = draw({ compact: true, diagram: true });
  expect(diagram).toContain("Task Dependency diagram");
  expect(diagram).not.toContain("dependency-graph-details");
  expect(diagram).toContain("Show the whole graph");
  expect(draw()).not.toContain('aria-label="Dependency view"');
});

it("draws offline notice and HTTP failure retry alert when present", () => {
  expect(draw({ online: false })).toContain(
    "Offline. The last Dependencies are read-only.",
  );
  expect(draw()).not.toContain("Offline.");
  const errHtml = draw({ loadError: "Could not load graph." });
  expect(errHtml).toContain('role="alert"');
  expect(errHtml).toContain("Could not load graph.");
  expect(errHtml).toContain('data-testid="dependency-graph-retry"');
});

it("says 'Task not found.' without a code when the root is gone", () => {
  const html = draw({ report: null, chain: [], layout: null, visible: [] });
  expect(html).toContain("Task not found.");
  expect(html).toContain("Back to Tasks");
  expect(html).not.toContain("graph-canvas");
  expect(html).not.toContain("error 3");
  expect(html).toContain('<h2 id="graph-stage-title">top</h2>');
});

it("marks a closed Task struck and keeps a Task with no Energy without a meter", () => {
  const { report, chain } = graphOf(
    [
      task("a", { energy: null }),
      task("b", {
        status: "done",
        completed_at: "2026-11-21T00:00:00Z" as never,
      }),
    ],
    [["b", "a"]],
    "a",
  );
  const state = openStage(id("a"));
  const html = renderToStaticMarkup(
    <GraphStageView
      report={report}
      chain={chain}
      layout={layout(report, visibleIds(state, report))}
      visible={visibleIds(state, report)}
      state={state}
      rootTitle="a"
      compact={false}
      diagram
      online
      projects={new Map()}
      handle={createGraphCanvasHandle()}
      menuOpen={false}
      copied={false}
      actions={actions}
    />,
  );
  const node = (name: string) =>
    [...html.matchAll(/<button[^>]*data-graph-node[^>]*>.*?<\/button>/gu)]
      .map(([tag]) => tag)
      .find((tag) => tag.includes(`data-task-id="${name}"`)) ?? "";
  expect(node("b")).toContain('data-state="done"');
  expect(node("b")).toContain("graph-meter");
  expect(node("a")).not.toContain("graph-meter");
});

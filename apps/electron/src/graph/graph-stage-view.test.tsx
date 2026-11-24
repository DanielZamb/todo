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
const gateFor =
  (report: GraphStageViewProps["report"]): GraphStageActions["editGate"] =>
  (taskId) => {
    const entry = report?.nodes.find((node) => node.task.id === taskId);
    return entry
      ? { allowed: true, task: entry.task }
      : { allowed: false, kind: "missing", reason: "Task not found." };
  };
const actions: GraphStageActions = {
  close: none,
  openTask: none,
  showDependencies: none,
  editGate: () => ({
    allowed: false,
    kind: "missing",
    reason: "Task not found.",
  }),
  editDependencies: none,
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
  setSearchQuery: none,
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
      searchQuery=""
      rootTitle="top"
      compact={false}
      diagram
      online
      projects={new Map()}
      handle={createGraphCanvasHandle()}
      menuOpen={false}
      copied={false}
      {...overrides}
      actions={{
        ...actions,
        editGate: gateFor(
          overrides.report === undefined ? report : overrides.report,
        ),
        ...overrides.actions,
      }}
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
      searchQuery=""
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
      searchQuery=""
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

function largeGraph() {
  const tasks = [
    task("hub", { title: "Hub root", energy: 2 }),
    ...Array.from({ length: 10 }, (_, index) => {
      const n = index + 1;
      if (n === 1) {
        return task("b1", {
          title: "Prepare release notes",
          energy: 1,
          description: null,
        });
      }
      if (n === 2) {
        return task("b2", {
          title: "Check invoices",
          energy: 2,
          description: "Compare yearly vendor quotes",
        });
      }
      return task(`b${n}`, {
        title: `Blocker task ${n}`,
        energy: 3,
        description: null,
      });
    }),
  ];
  const waits = tasks
    .filter((entry) => entry.id !== id("hub"))
    .map((entry) => ["hub", entry.id] as const);
  return graphOf(tasks, waits, "hub");
}

it("draws 'Search these Tasks' strictly above 10 Tasks, filters all lists with highlights, and renders 'No matching Tasks'", () => {
  const { report, chain } = largeGraph();
  const baseState = openStage(id("hub"));
  const eleven = visibleIds(baseState, report);
  expect(eleven).toHaveLength(11);

  const tenVisible = eleven.slice(0, 10);
  const atTen = renderToStaticMarkup(
    <GraphStageView
      report={report}
      chain={chain}
      layout={layout(report, tenVisible)}
      visible={tenVisible}
      state={baseState}
      searchQuery="release"
      rootTitle="Hub root"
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
  expect(atTen).not.toContain('data-testid="dependency-graph-search"');
  expect(atTen).not.toContain("Search these Tasks");
  expect(atTen).toContain("Blocker task 3");
  expect(atTen).not.toContain('<mark class="task-search-match">');

  const drawEleven = (searchQuery: string) =>
    renderToStaticMarkup(
      <GraphStageView
        report={report}
        chain={chain}
        layout={layout(report, eleven)}
        visible={eleven}
        state={baseState}
        searchQuery={searchQuery}
        rootTitle="Hub root"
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

  // 11 drawn Tasks with empty query renders the search field with matching accessible name & unfiltered rows.
  const emptyQueryHtml = drawEleven("");
  expect(emptyQueryHtml).toContain('data-testid="dependency-graph-search"');
  expect(emptyQueryHtml).toContain('type="search"');
  expect(emptyQueryHtml).toContain('aria-label="Search these Tasks"');
  expect(emptyQueryHtml).toContain('placeholder="Search these Tasks"');
  expect(emptyQueryHtml).toContain("What you can do now");
  expect(emptyQueryHtml).toContain("Prepare release notes");
  expect(emptyQueryHtml).toContain("Blocker task 3");
  expect(emptyQueryHtml).toContain(">None</p>");
  expect(emptyQueryHtml).not.toContain("No matching Tasks");
  expect(emptyQueryHtml).not.toContain('<mark class="task-search-match">');

  const railOf = (html: string) =>
    html.slice(html.indexOf('data-testid="dependency-graph-details"'));

  // Matching title query filters every non-empty rail list, leaves Diagram + Longest chain unfiltered, and marks the match.
  const matchHtml = drawEleven("release");
  const matchRail = railOf(matchHtml);
  expect(matchHtml.match(/data-graph-node/gu)).toHaveLength(11);
  expect(matchRail).toContain(
    'Prepare <mark class="task-search-match">release</mark> notes',
  );
  expect(matchRail).toContain('aria-label="Clear search"');
  expect(matchRail).not.toContain("Blocker task 3");
  expect(matchRail).toContain("Longest chain · 2");
  expect(matchRail).toContain("Tasks in diagram · 1");
  // Empty "Blocks" list (0 items originally) still renders "None", not "No matching Tasks".
  const blocksSection =
    matchRail.match(/data-section="blocks".*?<\/section>/u)?.[0] ?? "";
  expect(blocksSection).toContain(">None</p>");
  expect(blocksSection).not.toContain("No matching Tasks");

  // Description-only match renders excerpt with mark.
  const descRail = railOf(drawEleven("quotes"));
  expect(descRail).toContain('class="task-search-excerpt"');
  expect(descRail).toContain(
    'vendor <mark class="task-search-match">quotes</mark>',
  );
  expect(descRail).toContain("Check invoices");
  expect(descRail).not.toContain("Prepare release notes");

  // Non-matching query empties previously populated lists with "No matching Tasks".
  const noMatchRail = railOf(drawEleven("zzzznotfound"));
  expect(noMatchRail).toContain("No matching Tasks");
  const nextSection =
    noMatchRail.match(/data-section="lightest-next".*?<\/section>/u)?.[0] ?? "";
  expect(nextSection).toContain("No matching Tasks");
  expect(noMatchRail).not.toContain("Prepare release notes");
  expect(noMatchRail).toContain("Tasks in diagram · 0");
});

it("enables Edit Dependencies and Add dependency for both root and non-root Tasks, and disables with reason when gated", () => {
  const { report } = graphOf(diamond.tasks, diamond.waits, "top");
  const rootHtml = draw({ menuOpen: true });
  expect(rootHtml).toContain("Edit Dependencies…");
  expect(rootHtml).not.toContain("Show its Dependencies to edit");
  expect(rootHtml).not.toContain("Not available yet");

  // Non-root selected Task ("left") has an enabled Edit Dependencies button & menu item.
  const leftState: StageState = {
    ...openStage(id("top")),
    selected: id("left"),
  };
  const leftHtml = draw({ menuOpen: true }, leftState);
  const leftButton =
    leftHtml.match(/<button[^>]*>Edit Dependencies…<\/button>/)?.[0] ?? "";
  expect(leftButton).not.toContain("aria-disabled");
  const addDepItem = (html: string) =>
    html.match(/<div[^>]*role="menuitem"[^>]*>Add dependency…<\/div>/)?.[0] ??
    "";
  expect(addDepItem(leftHtml)).toContain("Add dependency…");
  expect(addDepItem(leftHtml)).not.toContain('aria-disabled="true"');

  // Dirty draft gate disables both button and menu item and renders explanatory reason.
  const dirtyHtml = draw(
    {
      menuOpen: true,
      actions: {
        ...actions,
        editGate: (taskId) => {
          if (taskId === id("left")) {
            return {
              allowed: false,
              kind: "dirty",
              reason:
                "This Task has unsaved changes in the editor. Save or discard them first.",
            };
          }
          const entry = report.nodes.find((n) => n.task.id === taskId);
          return entry
            ? { allowed: true, task: entry.task }
            : { allowed: false, kind: "missing", reason: "Task not found." };
        },
      },
    },
    leftState,
  );
  const dirtyButton =
    dirtyHtml.match(/<button[^>]*>Edit Dependencies…<\/button>/)?.[0] ?? "";
  expect(dirtyButton).toContain('aria-disabled="true"');
  expect(addDepItem(dirtyHtml)).toContain('aria-disabled="true"');
  expect(dirtyHtml).toContain('data-testid="dependency-graph-edit-reason"');
  expect(dirtyHtml).toContain(
    "This Task has unsaved changes in the editor. Save or discard them first.",
  );
});

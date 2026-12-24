import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  computeFitViewport,
  createGraphCanvasHandle,
  MIN_FIT_ZOOM,
} from "./graph-canvas.ts";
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

const loadText = async (path: string) => {
  const url = new URL(path, import.meta.url);
  const mod = (
    globalThis as {
      readonly process?: {
        readonly getBuiltinModule?: (id: string) => {
          readFileSync(u: URL, enc: "utf8"): string;
        };
      };
    }
  ).process?.getBuiltinModule?.("node:fs");
  return mod ? mod.readFileSync(url, "utf8") : (await fetch(url)).text();
};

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

function drawGraph(
  graph: Pick<ReturnType<typeof graphOf>, "report" | "chain">,
  state: StageState,
  overrides: Partial<GraphStageViewProps> = {},
) {
  const visible = overrides.visible ?? visibleIds(state, graph.report);
  return renderToStaticMarkup(
    <GraphStageView
      report={graph.report}
      chain={graph.chain}
      layout={layout(graph.report, visible)}
      visible={visible}
      state={state}
      searchQuery=""
      rootTitle={graph.report.task_id}
      compact={false}
      diagram
      online
      projects={new Map()}
      handle={createGraphCanvasHandle()}
      menuOpen={false}
      copied={false}
      {...overrides}
      actions={{ ...actions, ...overrides.actions }}
    />,
  );
}

function draw(
  overrides: Partial<GraphStageViewProps> = {},
  state: StageState = openStage(id("top")),
) {
  const graph = graphOf(diamond.tasks, diamond.waits, "top");
  return drawGraph(graph, state, {
    ...overrides,
    actions: {
      ...actions,
      editGate: gateFor(
        overrides.report === undefined ? graph.report : overrides.report,
      ),
      ...overrides.actions,
    },
  });
}

it("draws header chips, diagram nodes on the longest chain with dual SVG markers, and the whole graph toggle", () => {
  const near = draw();
  expect(near).toContain("Blocked");
  expect(near).toContain('data-testid="dependency-graph-overview"');
  expect(near).toContain("Show the whole graph · 5 Tasks");
  expect(near).toContain("4 of 5 Tasks shown");
  expect(near.match(/data-graph-node/gu)).toHaveLength(4);
  expect(near).toContain("Longest chain · 4");

  // Dual markers route critical-path edges to #graph-arrow-path (--important) and non-path edges to #graph-arrow.
  expect(near).toContain('id="graph-arrow"');
  expect(near).toContain('fill="var(--muted-foreground)"');
  expect(near).toContain('id="graph-arrow-path"');
  expect(near).toContain('fill="var(--important)"');
  expect(near).toContain('marker-end="url(#graph-arrow-path)"');
  expect(near).toContain('marker-end="url(#graph-arrow)"');

  // Rail panel ordering matches DESIGN.md: Selected Task -> Longest chain -> What you can do now -> Depends on -> Blocks -> Graph details -> Tasks in diagram.
  const order = [
    'aria-label="Selected Task"',
    'data-section="longest-chain"',
    'data-section="lightest-next"',
    'data-section="depends-on"',
    'data-section="blocks"',
    "Graph details",
    "Tasks in diagram ·",
  ].map((needle) => near.indexOf(needle));
  for (let i = 1; i < order.length; i += 1) {
    expect(order[i]).toBeGreaterThan(order[i - 1] ?? -1);
  }
  expect(near).toContain('data-variant="solid"');
  expect(near).toContain("Right-click to edit its Dependencies.");

  const whole = draw({}, showWhole(openStage(id("top")), true));
  expect(whole).toContain("Show nearby Tasks");
  expect(whole).toContain("5 of 5 Tasks shown");
  expect(whole).toContain('data-active="true"');
});

it("draws no toggle for a Task with no Dependencies, quiet 0 unblocks chip, and one node", () => {
  const html = drawGraph(
    graphOf(diamond.tasks, diamond.waits, "side"),
    openStage(id("side")),
  );
  expect(html).not.toContain("dependency-graph-overview");
  expect(html).toContain("1 of 1 Task shown");
  expect(html).toContain("Single Task");
  expect(html).not.toContain("Longest chain");
  expect(html.match(/data-graph-node/gu)).toHaveLength(1);
  // P2-4: 0 unblocks uses quiet tone instead of high-contrast dark pill.
  expect(html).toContain(
    'data-tone="quiet" data-kind="unblocks" data-count="0"',
  );
});

it("draws Compact as a List or a Diagram with SegmentedControl testids, never both", () => {
  const list = draw({ compact: true, diagram: false });
  expect(list).toContain('data-testid="dependency-graph-mode"');
  expect(list).toContain('data-testid="dependency-graph-list"');
  expect(list).toContain('data-testid="dependency-graph-diagram"');
  expect(list).toContain('aria-label="Dependency view"');
  expect(list).toContain("dependency-graph-details");
  expect(list).not.toContain("Task Dependency diagram");
  const diagram = draw({ compact: true, diagram: true });
  expect(diagram).toContain("Task Dependency diagram");
  expect(diagram).not.toContain("dependency-graph-details");
  expect(diagram).toContain("Show the whole graph");
  expect(diagram).toContain('aria-label="Zoom in"');
  expect(diagram).toContain('aria-label="Zoom out"');
  expect(diagram).toContain('data-testid="dependency-graph-reset"');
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

it("marks a closed Task struck in node and preview card and omits unconditional purple card border on P3 non-chain card", () => {
  const bGraph = graphOf(
    [
      task("a", { energy: null, priority: "P3" }),
      task("b", {
        status: "done",
        priority: "P2",
        completed_at: "2026-11-21T00:00:00Z" as never,
      }),
    ],
    [["b", "a"]],
    "b",
  );
  const html = drawGraph(bGraph, openStage(id("b")));
  const node = (name: string) =>
    [...html.matchAll(/<button[^>]*data-graph-node[^>]*>.*?<\/button>/gu)]
      .map(([tag]) => tag)
      .find((tag) => tag.includes(`data-task-id="${name}"`)) ?? "";
  expect(node("b")).toContain('data-state="done"');
  expect(node("b")).toContain('data-priority="P2"');
  expect(node("b")).toContain("graph-meter");
  expect(node("a")).not.toContain("graph-meter");
  // Closed card carries data-state="closed".
  expect(html).toContain(
    'class="graph-card" aria-label="Selected Task" data-state="closed"',
  );

  // Standalone P3 root (not on a chain) omits data-path so card keeps quiet --border.
  const isolated = graphOf(
    [task("solo", { priority: "P3", energy: null })],
    [],
    "solo",
  );
  const soloHtml = drawGraph(isolated, openStage(id("solo")));
  const cardTag =
    soloHtml.match(/<section class="graph-card"[^>]*>/u)?.[0] ?? "";
  expect(cardTag).toContain('data-priority="P3"');
  expect(cardTag).not.toContain('data-path="true"');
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

it("starts long rail sections with five rows and shows every match of a search", () => {
  const graph = largeGraph();
  const state = openStage(id("hub"));
  const section = (html: string, name: string) =>
    html
      .slice(html.indexOf('data-testid="dependency-graph-details"'))
      .match(new RegExp(`data-section="${name}".*?</section>`, "u"))?.[0] ?? "";
  const rows = (html: string) => html.match(/class="graph-row"/gu)?.length ?? 0;
  const draw = (searchQuery: string) =>
    section(
      drawGraph(graph, state, {
        visible: visibleIds(state, graph.report),
        searchQuery,
        rootTitle: "Hub root",
      }),
      "depends-on",
    );

  const quiet = draw("");
  expect(quiet).toContain("Depends on <span>· 10</span>");
  expect(rows(quiet)).toBe(5);
  expect(quiet).toContain('aria-label="Show all 10: Depends on"');
  expect(quiet).toContain('aria-expanded="false"');

  const searched = draw("Blocker task");
  expect(rows(searched)).toBe(8);
  expect(searched).not.toContain("more-list-toggle");
});

it("draws 'Search these Tasks' strictly above 10 Tasks, filters all lists with highlights, and renders 'No matching Tasks'", () => {
  const graph = largeGraph();
  const baseState = openStage(id("hub"));
  const eleven = visibleIds(baseState, graph.report);
  expect(eleven).toHaveLength(11);

  const tenVisible = eleven.slice(0, 10);
  const atTen = drawGraph(graph, baseState, {
    visible: tenVisible,
    searchQuery: "release",
    rootTitle: "Hub root",
  });
  expect(atTen).not.toContain('data-testid="dependency-graph-search"');
  expect(atTen).not.toContain("Search these Tasks");
  expect(atTen).toContain("Blocker task 3");
  expect(atTen).not.toContain('<mark class="task-search-match">');

  const drawEleven = (searchQuery: string) =>
    drawGraph(graph, baseState, {
      visible: eleven,
      searchQuery,
      rootTitle: "Hub root",
    });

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

it("enforces Pack 2 visual & layout fixes (P2-1, P2-2, P2-4, P2-5, P2-6, P2-9)", async () => {
  const [stageCss, railCss, iconsSource] = await Promise.all([
    loadText("./graph-stage.css"),
    loadText("./graph-rail.css"),
    loadText("./graph-icons.tsx"),
  ]);

  // P2-1: flex column .graph-stage + flex: 1 1 0 .graph-body (no 3-row grid collapse).
  const stageRule = stageCss.match(/\.graph-stage\s*\{[^}]+\}/u)?.[0] ?? "";
  expect(stageRule).toContain("display: flex;");
  expect(stageRule).toContain("flex-direction: column;");
  expect(stageRule).not.toContain("grid-template-rows");
  const bodyRule = stageCss.match(/\.graph-body\s*\{[^}]+\}/u)?.[0] ?? "";
  expect(bodyRule).toContain("flex: 1 1 0;");

  // P2-2: multi-line rail row buttons + section gap.
  const rowOpenRule =
    railCss.match(/\.graph-row-open\[data-slot="button"\]\s*\{[^}]+\}/u)?.[0] ??
    "";
  expect(rowOpenRule).toContain("block-size: auto;");
  expect(rowOpenRule).toContain("white-space: normal;");
  expect(rowOpenRule).toContain("justify-items: start;");
  expect(railCss).toContain("gap: var(--near);");
  expect(railCss).toContain("gap: var(--apart);");

  // P2-4: P2 theme tokens (--warning / --tint-warning) without raw oklch literals, dark-mode --link energy meter, conditional card purple border.
  const p2NodeRule =
    stageCss.match(
      /\.graph-node\[data-priority="P2"\] \.graph-priority\s*\{[^}]+\}/u,
    )?.[0] ?? "";
  expect(p2NodeRule).toContain("background: var(--warning);");
  expect(p2NodeRule).not.toContain("var(--primary)");
  expect(p2NodeRule).not.toContain("oklch(");
  const p2PillRule =
    railCss.match(/\.graph-pill\[data-priority="P2"\]\s*\{[^}]+\}/u)?.[0] ?? "";
  expect(p2PillRule).toContain("background: var(--tint-warning);");
  expect(p2PillRule).toContain("color: var(--warning);");
  expect(p2PillRule).not.toContain("oklch(");
  expect(railCss).toContain(
    ':root[data-appearance="dark"] .graph-meter i[data-on]',
  );
  expect(railCss).toContain("background: var(--link);");
  const baseCardRule = railCss.match(/\.graph-card\s*\{[^}]+\}/u)?.[0] ?? "";
  expect(baseCardRule).not.toContain("var(--important)");
  expect(railCss).toContain(
    '.graph-card[data-state="open"][data-priority="P1"]',
  );

  // P2-5: single focus ring on search group, non-overlapping priority dot, purple chain rail, open-shackle unlock icon.
  expect(railCss).toContain(
    '.graph-search-field[data-slot="input-group"]:has(:focus-visible)',
  );
  expect(railCss).toContain(
    '.graph-search-field [data-slot="input"]:focus-visible {\n  outline: none;',
  );
  expect(stageCss).toContain("background-color: var(--surface-sunk);");
  expect(stageCss).toMatch(/\.graph-priority\s*\{[^}]*position:\s*static;/u);
  expect(railCss).toContain(".graph-chain ol::before");
  expect(iconsSource).toContain("M7 11V6a5 5 0 0 1 8.8-3.2");

  // P2-6: Compact scrollable chip strip.
  expect(stageCss).toContain("overflow-x: auto;");
  expect(stageCss).toContain("scrollbar-width: none;");
  expect(stageCss).toContain(
    '.graph-stage[data-compact] .graph-chips li[data-kind="shape"]',
  );

  // P2-9: readable MIN_FIT_ZOOM floor centered on root for wide 12-Task 6-rank graphs, full fit for small graphs.
  const twelveTasks = Array.from({ length: 12 }, (_, i) =>
    task(`t${i + 1}`, { title: `Step ${i + 1}` }),
  );
  const sixRankWaits: Array<[string, string]> = [
    ["t2", "t1"],
    ["t3", "t2"],
    ["t4", "t3"],
    ["t5", "t4"],
    ["t6", "t5"],
    ["t7", "t1"],
    ["t8", "t2"],
    ["t9", "t3"],
    ["t10", "t4"],
    ["t11", "t5"],
    ["t12", "t6"],
  ];
  const wideGraph = graphOf(twelveTasks, sixRankWaits, "t4");
  const wideLayout = layout(wideGraph.report, wideTasks(wideGraph.report));
  expect(computeFitViewport(800, 600, wideLayout, id("t4"))).toMatchObject({
    zoom: MIN_FIT_ZOOM,
  });
  const small = graphOf(diamond.tasks, diamond.waits, "top");
  const smallLayout = layout(
    small.report,
    visibleIds(openStage(id("top")), small.report),
  );
  expect(computeFitViewport(1100, 700, smallLayout, id("top"))).toBeUndefined();
});

function wideTasks(report: GraphStageViewProps["report"]) {
  return (report?.nodes ?? []).map((entry) => entry.task.id);
}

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

it("promotes Copy as Mermaid outside Collapsible and upgrades Graph sidebar storytelling", async () => {
  const html = draw();
  const rail = html.slice(
    html.indexOf('data-testid="dependency-graph-details"'),
  );
  const mermaidIdx = rail.indexOf(
    'data-testid="dependency-graph-copy-mermaid"',
  );
  const firstCollapsibleIdx = rail.indexOf('data-slot="collapsible"');

  expect(mermaidIdx).toBeGreaterThan(-1);
  expect(firstCollapsibleIdx).toBeGreaterThan(-1);
  expect(mermaidIdx).toBeLessThan(firstCollapsibleIdx);
  expect(rail.slice(firstCollapsibleIdx)).not.toContain(
    'data-testid="dependency-graph-copy-mermaid"',
  );
  expect(rail).toContain("Copy as Mermaid");

  const copiedRail = draw({ copied: true });
  expect(copiedRail).toContain("Copied Mermaid");
  expect(copiedRail).toContain('data-copied="true"');

  // Storytelling hierarchy: Dependency flow track, narrative, directional cues, numbered chain steps.
  expect(rail).toContain('data-testid="dependency-graph-story"');
  expect(rail).toContain('data-testid="dependency-graph-flow-track"');
  expect(rail).toContain('data-testid="dependency-graph-narrative"');
  expect(rail).toContain(
    "Blocked by 2 open Dependencies; finishing it unlocks 1 Task.",
  );
  expect(rail).toContain("→");
  expect(rail).toContain('data-flow="ready"');
  expect(rail).toContain("Start here");
  expect(rail).toContain('data-flow="upstream"');
  expect(rail).toContain("Upstream");
  expect(rail).toContain('data-flow="downstream"');
  expect(rail).toContain("Downstream");
  expect(rail).toContain('class="graph-chain-step"');
  expect(rail).toContain('class="graph-chain-root-tag"');

  const [indexCss, storyCss] = await Promise.all([
    loadText("../index.css"),
    loadText("./graph-story.css"),
  ]);
  const definedVars = new Set(
    [...indexCss.matchAll(/--([a-zA-Z0-9_-]+)\s*:/gu)].map(
      ([, name]) => `--${name}`,
    ),
  );
  const usedVars = [
    ...storyCss.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)\s*[),]/gu),
  ].map(([, v]) => v as string);
  expect(usedVars.length).toBeGreaterThan(0);
  expect(usedVars.filter((v) => !definedVars.has(v))).toEqual([]);
  expect(storyCss).not.toMatch(
    new RegExp(`--(?:tint-)?warning|--${"popover"}`, "u"),
  );
});

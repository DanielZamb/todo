import type { observeWindow } from "../m4-9/observe-window.ts";
import type { SeededWave1 } from "./fixture.ts";
import {
  dependencyChoiceSelector,
  dependencyDialogExpression,
  filterDialogExpression,
  firstDependencyChoiceExpression,
  graphNodeSelector,
  graphStageExpression,
  type InteractionSpec,
  quickAddExpression,
  wave1Selectors as s,
  seriesDialogExpression,
  spotlightExpression,
  wave1Interactions as w,
} from "./selectors.ts";

export interface Wave1SampleMeta {
  readonly batch: number;
  readonly iteration: number;
  readonly warmup: boolean;
}

export interface Wave1JourneyContext {
  readonly win: Awaited<ReturnType<typeof observeWindow>>;
  readonly fixture: SeededWave1;
  seriesPreset: "daily" | "weekdays";
  readonly interactCategory: (
    journey: string,
    sample: Wave1SampleMeta,
    spec: InteractionSpec,
    run: () => Promise<void>,
  ) => Promise<void>;
  readonly waitForCondition: (
    test: () => Promise<boolean>,
    message: string,
    timeoutMs?: number,
  ) => Promise<void>;
  readonly waitListReady: (label: string) => Promise<void>;
  readonly checkHeading: (expected: string) => Promise<void>;
  readonly openTask: (
    journey: string,
    sample: Wave1SampleMeta,
    title: string,
  ) => Promise<void>;
  readonly closeEditor: (
    journey: string,
    sample: Wave1SampleMeta,
  ) => Promise<void>;
}

/** Add a Dependency on the given Task in the open picker, then remove it. */
async function toggleDependencyTwice(
  { win, interactCategory, waitForCondition }: Wave1JourneyContext,
  journey: string,
  sample: Wave1SampleMeta,
  candidateId: string,
) {
  const choiceSel = dependencyChoiceSelector(candidateId);
  const depExpr = dependencyDialogExpression(candidateId);
  await waitForCondition(async () => {
    const dep = (await win.query(depExpr)) as {
      candidatePresent: boolean;
    } | null;
    return Boolean(dep?.candidatePresent);
  }, "Dependency candidate missing in picker");
  await interactCategory(journey, sample, w.toggleDependency, () =>
    win.clickSelector(choiceSel),
  );
  await waitForCondition(async () => {
    const dep = (await win.query(depExpr)) as {
      candidateChecked: boolean;
      pendingCount: number;
    } | null;
    return Boolean(dep?.candidateChecked && dep.pendingCount === 0);
  }, "Dependency add did not settle");
  await interactCategory(journey, sample, w.toggleDependency, () =>
    win.clickSelector(choiceSel),
  );
  await waitForCondition(async () => {
    const dep = (await win.query(depExpr)) as {
      candidateChecked: boolean;
      pendingCount: number;
    } | null;
    return Boolean(dep && !dep.candidateChecked && dep.pendingCount === 0);
  }, "Dependency remove did not settle");
}

/**
 * The Dependency picker without a search, which lists every Task (M9 f3c93e6d).
 * It is not one of the Wave 1 journeys, whose picker is always searched.
 */
export async function runUnsearchedPicker(
  ctx: Wave1JourneyContext,
  sample: Wave1SampleMeta,
): Promise<void> {
  const {
    win,
    fixture,
    interactCategory,
    waitForCondition,
    openTask,
    closeEditor,
  } = ctx;
  const journey = "dependency-unsearched";
  await openTask(journey, sample, fixture.depRoot.title);
  await interactCategory(journey, sample, w.openDependencies, () =>
    win.clickPrefix("tab", "Dependencies", s.editorRegion),
  );
  await interactCategory(journey, sample, w.openDependencyPicker, () =>
    win.clickSelector(s.dependencyAdd),
  );
  // The dialog can be open a moment before its rows are drawn.
  let candidate = "";
  await waitForCondition(async () => {
    const found = await win.query(firstDependencyChoiceExpression);
    if (typeof found === "string") candidate = found;
    return candidate !== "";
  }, "The Dependency picker offers no Task");
  await toggleDependencyTwice(ctx, journey, sample, candidate);
  await interactCategory(journey, sample, w.closeDependencyPicker, () =>
    win.clickSelector(s.dependencyClose),
  );
  await closeEditor(journey, sample);
}

/** Run all seven Wave 1 Electron interaction journeys for one iteration. */
export async function runWave1Iteration(
  ctx: Wave1JourneyContext,
  sample: Wave1SampleMeta,
  onJourney: (journey: string) => void,
): Promise<void> {
  const {
    win,
    fixture,
    interactCategory,
    waitForCondition,
    waitListReady,
    checkHeading,
    openTask,
    closeEditor,
  } = ctx;

  onJourney("view-switch");
  await interactCategory("view-switch", sample, w.viewSwitch, () =>
    win.clickPrefix("button", "Today", s.planningNav),
  );
  await checkHeading("Today");
  await waitListReady("Today view stayed busy");
  await interactCategory("view-switch", sample, w.viewSwitch, () =>
    win.clickPrefix("button", fixture.viewProject, s.projectsNav),
  );
  await checkHeading(fixture.viewProject);
  await waitListReady("Project view stayed busy");
  await interactCategory("view-switch", sample, w.viewSwitch, () =>
    win.clickPrefix("button", "All tasks", s.planningNav),
  );
  await checkHeading("All tasks");
  await waitListReady("All tasks view stayed busy");

  onJourney("search-spotlight");
  await interactCategory("search-spotlight", sample, w.search, () =>
    win.fill("Search tasks", "Wave", s.searchRegion),
  );
  await waitForCondition(async () => {
    const spot = (await win.query(spotlightExpression)) as {
      open: boolean;
      cards: { reason: string | null; title: string | null }[];
      clearVisible: boolean;
    } | null;
    return Boolean(
      spot?.open &&
        spot.clearVisible &&
        spot.cards.length === 3 &&
        spot.cards[0]?.reason === "due" &&
        spot.cards[0]?.title === fixture.spotlightDueTitle,
    );
  }, "Spotlight 3-card tray did not appear");
  await interactCategory("search-spotlight", sample, w.selectTask, () =>
    win.clickSelector(s.spotlightDueCard),
  );
  await closeEditor("search-spotlight", sample);
  await interactCategory("search-spotlight", sample, w.clearSearch, () =>
    win.click("button", "Clear search", s.searchRegion),
  );
  await waitForCondition(async () => {
    const spot = (await win.query(spotlightExpression)) as {
      open: boolean;
      queryText: string | null;
    } | null;
    return Boolean(spot && !spot.open && spot.queryText === "");
  }, "Search spotlight did not clear");

  onJourney("quick-add");
  await interactCategory("quick-add", sample, w.openQuickAdd, () =>
    win.click("button", "Quick add"),
  );
  const quickTitle = `Quick Bench b${sample.batch} i${sample.iteration} #Tag1 p1`;
  await interactCategory("quick-add", sample, w.editQuickAdd, () =>
    win.fill("Title", quickTitle, s.quickAddBar),
  );
  await interactCategory("quick-add", sample, w.parseQuickAdd, async () => {
    // Wait for the 160ms debounced parse started by editQuickAdd.
  });
  await waitForCondition(async () => {
    const quick = (await win.query(quickAddExpression)) as {
      open: boolean;
      parsed: boolean;
      submitDisabled: boolean;
    } | null;
    return Boolean(quick?.open && quick.parsed && !quick.submitDisabled);
  }, "Quick add draft did not parse");
  await interactCategory("quick-add", sample, w.quickAdd, () =>
    win.click("button", "Add task", s.quickAddBar),
  );
  await waitForCondition(async () => {
    const quick = (await win.query(quickAddExpression)) as {
      open: boolean;
    } | null;
    return Boolean(quick && !quick.open);
  }, "Quick add bar did not close after submit");

  onJourney("filter-modal");
  await interactCategory("filter-modal", sample, w.openFilters, () =>
    win.clickPrefix("button", "Filters", s.searchRegion),
  );
  await waitForCondition(async () => {
    const modal = (await win.query(filterDialogExpression)) as {
      open: boolean;
    } | null;
    return Boolean(modal?.open);
  }, "Filter dialog did not open");
  await win.click("button", "Show all filters", s.filterDialog);
  await waitForCondition(async () => {
    const modal = (await win.query(filterDialogExpression)) as {
      showingAll: boolean;
    } | null;
    return Boolean(modal?.showingAll);
  }, "Filter dialog did not show all filters");
  await win.clickPrefix("button", "More filters", s.filterDialog);
  await waitForCondition(async () => {
    const modal = (await win.query(filterDialogExpression)) as {
      moreExpanded: boolean;
    } | null;
    return Boolean(modal?.moreExpanded);
  }, "Filter dialog did not expand More filters");
  await interactCategory("filter-modal", sample, w.tagFilter, () =>
    win.click("button", `#${fixture.filterTag}`, s.filterDialog),
  );
  await interactCategory("filter-modal", sample, w.applyFilters, () =>
    win.click("button", "Apply filters", s.filterDialog),
  );
  await waitForCondition(async () => {
    const modal = (await win.query(filterDialogExpression)) as {
      open: boolean;
      clearVisible: boolean;
    } | null;
    return Boolean(modal && !modal.open && modal.clearVisible);
  }, "Filter modal did not apply chip");
  await interactCategory("filter-modal", sample, w.clearFilters, () =>
    win.click("button", "Clear filters", s.searchRegion),
  );
  await waitForCondition(async () => {
    const modal = (await win.query(filterDialogExpression)) as {
      clearVisible: boolean;
    } | null;
    return Boolean(modal && !modal.clearVisible);
  }, "Clear filters did not clear active chip");

  onJourney("series-dialog");
  await openTask("series-dialog", sample, fixture.seriesTask.title);
  await interactCategory("series-dialog", sample, w.openSeries, () =>
    win.click("button", "Recurrence", s.editorRegion),
  );
  const nextPreset = ctx.seriesPreset === "daily" ? "weekdays" : "daily";
  const nextLabel = nextPreset === "weekdays" ? "Weekdays" : "Daily";
  await interactCategory("series-dialog", sample, w.editRule, () =>
    win.click("radio", nextLabel, s.seriesDialog),
  );
  ctx.seriesPreset = nextPreset;
  await interactCategory("series-dialog", sample, w.saveSeries, () =>
    win.click("button", "Save Series", s.seriesDialog),
  );
  await waitForCondition(async () => {
    const dialog = (await win.query(seriesDialogExpression)) as {
      open: boolean;
      editorSummary: string | null;
    } | null;
    return Boolean(
      dialog && !dialog.open && dialog.editorSummary === nextLabel,
    );
  }, "Series dialog did not save and close");
  await closeEditor("series-dialog", sample);

  onJourney("dependency-dialog");
  await openTask("dependency-dialog", sample, fixture.depRoot.title);
  await interactCategory("dependency-dialog", sample, w.openDependencies, () =>
    win.clickPrefix("tab", "Dependencies", s.editorRegion),
  );
  await interactCategory(
    "dependency-dialog",
    sample,
    w.openDependencyPicker,
    () => win.clickSelector(s.dependencyAdd),
  );
  await interactCategory("dependency-dialog", sample, w.dependencySearch, () =>
    win.fill(
      "Search Tasks in this Profile",
      fixture.depCandidate.title,
      s.dependencyPicker,
    ),
  );
  await toggleDependencyTwice(
    ctx,
    "dependency-dialog",
    sample,
    fixture.depCandidate.id,
  );
  await interactCategory(
    "dependency-dialog",
    sample,
    w.closeDependencyPicker,
    () => win.clickSelector(s.dependencyClose),
  );
  await closeEditor("dependency-dialog", sample);

  onJourney("dependency-graph");
  await openTask("dependency-graph", sample, fixture.graphRoot.title);
  await interactCategory("dependency-graph", sample, w.openDependencies, () =>
    win.clickPrefix("tab", "Dependencies", s.editorRegion),
  );
  await interactCategory(
    "dependency-graph",
    sample,
    w.showDependencyDiagram,
    () => win.clickSelector(s.graphOpen),
  );
  await waitForCondition(async () => {
    const graph = (await win.query(graphStageExpression)) as {
      open: boolean;
      nodeCount: number;
      overviewVisible: boolean;
    } | null;
    return Boolean(
      graph?.open && graph.nodeCount >= 2 && graph.overviewVisible,
    );
  }, "Dependency graph did not render");
  await interactCategory("dependency-graph", sample, w.graphSelect, () =>
    win.clickSelector(graphNodeSelector(fixture.graphNeighbor.id)),
  );
  await interactCategory("dependency-graph", sample, w.graphGroup, () =>
    win.clickSelector(s.graphOverview),
  );
  await waitForCondition(async () => {
    const graph = (await win.query(graphStageExpression)) as {
      nodeCount: number;
      overviewActive: boolean;
    } | null;
    return Boolean(
      graph?.overviewActive && graph.nodeCount === fixture.graphChainLength,
    );
  }, "Dependency graph whole toggle did not expand component");
  await interactCategory("dependency-graph", sample, w.graphGroup, () =>
    win.clickSelector(s.graphOverview),
  );
  await interactCategory("dependency-graph", sample, w.closeGraph, () =>
    win.clickSelector(s.graphClose),
  );
  await closeEditor("dependency-graph", sample);
}

export interface InteractionSpec {
  readonly inventory_id: string;
  readonly subtype: string;
}

export const wave1Interactions = {
  viewSwitch: { inventory_id: "I04", subtype: "viewSwitch" },
  openFilters: { inventory_id: "I05", subtype: "openFilters" },
  tagFilter: { inventory_id: "I05", subtype: "tagFilter" },
  applyFilters: { inventory_id: "I05", subtype: "applyFilters" },
  clearFilters: { inventory_id: "I05", subtype: "clearFilters" },
  search: { inventory_id: "I06", subtype: "search" },
  clearSearch: { inventory_id: "I06", subtype: "clearSearch" },
  selectTask: { inventory_id: "I07", subtype: "task.selection.pointer" },
  closeInspector: { inventory_id: "I07", subtype: "closeInspector" },
  openQuickAdd: { inventory_id: "I11", subtype: "openQuickAdd" },
  editQuickAdd: { inventory_id: "I11", subtype: "editQuickAdd" },
  parseQuickAdd: { inventory_id: "I11", subtype: "parseQuickAdd" },
  quickAdd: { inventory_id: "I11", subtype: "quickAdd" },
  openSeries: { inventory_id: "I17", subtype: "openSeries" },
  editRule: { inventory_id: "I17", subtype: "editRule" },
  saveSeries: { inventory_id: "I17", subtype: "saveSeries" },
  openDependencies: { inventory_id: "I21", subtype: "openDependencies" },
  openDependencyPicker: {
    inventory_id: "I21",
    subtype: "openDependencyPicker",
  },
  dependencySearch: { inventory_id: "I21", subtype: "dependencySearch" },
  toggleDependency: { inventory_id: "I21", subtype: "toggleDependency" },
  closeDependencyPicker: {
    inventory_id: "I21",
    subtype: "closeDependencyPicker",
  },
  showDependencyDiagram: {
    inventory_id: "I23",
    subtype: "showDependencyDiagram",
  },
  graphSelect: { inventory_id: "I23", subtype: "graphSelect" },
  graphGroup: { inventory_id: "I23", subtype: "graphGroup" },
  closeGraph: { inventory_id: "I23", subtype: "closeGraph" },
} as const satisfies Record<string, InteractionSpec>;

export const wave1Selectors = {
  planningNav: 'nav[aria-label="Planning views"]',
  projectsNav: 'nav[aria-label="Projects"]',
  searchRegion: ".task-search",
  listRegion: ".task-search-result",
  editorRegion: ".task-editor",
  quickAddBar: 'section[aria-label="Quick add"]',
  filterDialog: ".task-filter-dialog",
  seriesDialog: ".series-dialog",
  dependencyPicker: '[data-testid="dependency-picker"]',
  dependencyAdd: '[data-testid="dependency-add"]',
  dependencyClose: '[data-testid="dependency-picker-close"]',
  graphOpen: 'button[aria-label="Open Dependency graph"]',
  graphStage: '[data-testid="dependency-graph"]',
  graphOverview: '[data-testid="dependency-graph-overview"]',
  graphClose: '[data-testid="dependency-graph-close"]',
  spotlightDueCard:
    'section[aria-label="Top results"] .spotlight-card[data-reason="due"]',
} as const;

export const dependencyChoiceSelector = (candidateId: string) =>
  `[data-testid="dependency-choice-${candidateId}"]`;

export const graphNodeSelector = (taskId: string) =>
  `[data-testid="dependency-graph"] [data-graph-node][data-task-id="${taskId}"]`;

export const activeViewExpression = `(() => {
  const heading = document.querySelector("#view-title");
  const planningCurrent = document.querySelector(
    'nav[aria-label="Planning views"] button[aria-current="page"]',
  );
  const projectCurrent = document.querySelector(
    'nav[aria-label="Projects"] button[aria-current="page"]',
  );
  return {
    heading: heading?.textContent?.trim() ?? null,
    planningNav: planningCurrent?.textContent?.trim() ?? null,
    projectsNav: projectCurrent?.textContent?.trim() ?? null,
  };
})()`;

export const spotlightExpression = `(() => {
  const spotlight = document.querySelector('section[aria-label="Top results"]');
  const input = document.querySelector('.task-search [aria-label="Search tasks"]');
  const cards = Array.from(spotlight?.querySelectorAll(".spotlight-card") ?? [], (card) => ({
    reason: card.getAttribute("data-reason"),
    title: card.querySelector(".spotlight-title")?.textContent?.trim() ?? null,
  }));
  return {
    open: Boolean(spotlight),
    queryText:
      input === null
        ? null
        : "value" in input
          ? String(input.value)
          : (input.textContent?.trim() ?? null),
    clearVisible: Boolean(document.querySelector(".task-search-clear")),
    cards,
  };
})()`;

export const quickAddExpression = `(() => {
  const bar = document.querySelector('section[aria-label="Quick add"]');
  if (!bar) return { open: false, title: null, busy: null, parsed: false, submitDisabled: true };
  const titleInput = bar.querySelector("#quick-title");
  const form = bar.querySelector("form");
  const submit = bar.querySelector('button[type="submit"]');
  return {
    open: true,
    title: titleInput && "value" in titleInput ? String(titleInput.value) : null,
    busy: form?.getAttribute("aria-busy") ?? null,
    parsed: Boolean(bar.querySelector(".parsed-draft")),
    submitDisabled: Boolean(submit?.hasAttribute("disabled")),
  };
})()`;

export const filterDialogExpression = `(() => {
  const dialog = document.querySelector(".task-filter-dialog");
  const trigger = document.querySelector(".task-filter-trigger");
  return {
    open: Boolean(dialog),
    showingAll: Boolean(dialog?.querySelector(".filter-more-trigger")),
    moreExpanded: Boolean(dialog?.querySelector('[data-tag="true"]')),
    activeCount: dialog ? dialog.querySelectorAll(".filter-active-list li").length : 0,
    error: dialog?.querySelector('[role="alert"]')?.textContent?.trim() ?? null,
    clearVisible: Boolean(document.querySelector(".task-clear-filters")),
    triggerLabel: trigger?.getAttribute("aria-label") ?? null,
  };
})()`;

export const seriesDialogExpression = `(() => {
  const dialog = document.querySelector(".series-dialog");
  const status = dialog?.querySelector('[role="status"]')?.textContent?.trim() ?? null;
  const editorSummary = document.querySelector(".series-recurrence-summary span")?.textContent?.trim() ?? null;
  return {
    open: Boolean(dialog),
    rule: dialog?.querySelector(".rule-preview code")?.textContent?.trim() ?? null,
    busy: Boolean(status?.includes("Pending")),
    editorSummary,
  };
})()`;

export function dependencyDialogExpression(candidateId: string): string {
  const choiceSelector = dependencyChoiceSelector(candidateId);
  return `(() => {
  const dialog = document.querySelector('[data-testid="dependency-picker"]');
  if (!dialog) {
    return { open: false, query: null, choiceCount: 0, candidatePresent: false, candidateChecked: false, pendingCount: 0 };
  }
  const input = dialog.querySelector('[aria-label="Search Tasks in this Profile"]');
  const choice = dialog.querySelector(${JSON.stringify(choiceSelector)});
  const checked = Boolean(
    choice && (
      choice.getAttribute("aria-checked") === "true" ||
      choice.hasAttribute("data-checked") ||
      ("checked" in choice && Boolean(choice.checked))
    ),
  );
  return {
    open: true,
    query: input && "value" in input ? String(input.value) : null,
    choiceCount: dialog.querySelectorAll(".dependency-choices li").length,
    candidatePresent: Boolean(choice),
    candidateChecked: checked,
    pendingCount: dialog.querySelectorAll('[data-pending="true"]').length,
  };
})()`;
}

/** The id of the first Task the open picker offers that is neither chosen nor refused. */
export const firstDependencyChoiceExpression = `(() => {
  const free = [...document.querySelectorAll('[data-testid="dependency-picker"] [data-testid^="dependency-choice-"]')]
    .find((choice) => choice.getAttribute("aria-checked") !== "true" &&
      choice.getAttribute("aria-disabled") !== "true" && !choice.hasAttribute("data-disabled"));
  return free ? free.getAttribute("data-testid").slice("dependency-choice-".length) : null;
})()`;

export const graphStageExpression = `(() => {
  const stage = document.querySelector('[data-testid="dependency-graph"]');
  if (!stage) {
    return { open: false, nodeCount: 0, selectedId: null, overviewVisible: false, overviewActive: false, overviewLabel: null };
  }
  const selected = stage.querySelector('[data-graph-node][data-selected="true"]');
  const overview = stage.querySelector('[data-testid="dependency-graph-overview"]');
  return {
    open: true,
    nodeCount: stage.querySelectorAll("[data-graph-node]").length,
    selectedId: selected?.getAttribute("data-task-id") ?? null,
    overviewVisible: Boolean(overview),
    overviewActive: Boolean(overview?.hasAttribute("data-active")),
    overviewLabel: overview?.textContent?.trim() ?? null,
  };
})()`;

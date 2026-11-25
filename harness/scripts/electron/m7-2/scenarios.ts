import { decodeScenario, type Scenario } from "../../../src/scenario.ts";
import { rewriteElectronBoundary } from "../rewrite-task-boundary.ts";
import { M72_FIXTURE_SPEC } from "./seed.ts";

export type M72Checkbox = {
  readonly number: number;
  readonly id: M72CheckboxId;
  readonly scenarioId: string;
  readonly title: string;
  readonly sourceFiles: readonly string[];
  readonly selectors: readonly string[];
};

export type M72CheckboxId =
  | "project-filter-select"
  | "tag-filter-select"
  | "priority-filter-select"
  | "filters-popover-apply"
  | "batch-edit-tasks"
  | "import-preview-apply"
  | "appearance-toggle"
  | "quick-add-button"
  | "sidebar-projects-open"
  | "planning-header-date"
  | "group-counts-filtered"
  | "footer-total-visible"
  | "series-create-first-occurrence"
  | "series-edit-preset-save"
  | "series-skip-occurrence"
  | "series-custom-rule-skip";

export const M72_CHECKBOXES: readonly M72Checkbox[] = [
  {
    number: 1,
    id: "project-filter-select",
    scenarioId: "m72-01-project-filter",
    title: "Choose a Project from the Project filter select",
    sourceFiles: [
      "apps/electron/src/search/task-filters.tsx",
      "apps/electron/src/search/task-filter-lines.tsx",
      "apps/electron/src/search/task-search.tsx",
    ],
    selectors: [
      "Filters",
      "Show all filters",
      "Filter by Project",
      "Apply filters",
      "Clear filters",
    ],
  },
  {
    number: 2,
    id: "tag-filter-select",
    scenarioId: "m72-02-tag-filter",
    title: "Choose a Tag from the Tag filter select",
    sourceFiles: [
      "apps/electron/src/search/task-filters.tsx",
      "apps/electron/src/search/task-filter-lines.tsx",
    ],
    selectors: [
      "Filters",
      "Show all filters",
      "More filters",
      "Filter by Tag",
      "Apply filters",
    ],
  },
  {
    number: 3,
    id: "priority-filter-select",
    scenarioId: "m72-03-priority-filter",
    title: "Choose a Priority from the Priority filter select",
    sourceFiles: [
      "apps/electron/src/search/task-filters.tsx",
      "apps/electron/src/search/task-filter-lines.tsx",
    ],
    selectors: ["Filters", "Show all filters", "Priority", "Apply filters"],
  },
  {
    number: 4,
    id: "filters-popover-apply",
    scenarioId: "m72-04-filters-popover",
    title: "Open Filters popover and apply a filter via Filter tasks",
    sourceFiles: [
      "apps/electron/src/search/task-filters.tsx",
      "apps/electron/src/search/task-search.tsx",
    ],
    selectors: [
      "Filter tasks",
      "Type a filter",
      "Apply filters",
      "Clear filters",
    ],
  },
  {
    number: 5,
    id: "batch-edit-tasks",
    scenarioId: "m72-05-batch-edit",
    title: "Open Edit Tasks… and batch-edit selected Tasks",
    sourceFiles: [
      "apps/electron/src/tasks/workspace-dialogs.tsx",
      "apps/electron/src/tasks/batch-edit-dialog.tsx",
      "apps/electron/src/tasks/batch-edit-selection.tsx",
    ],
    selectors: [
      "More actions",
      "Edit Tasks…",
      "Edit Tasks",
      "Preview",
      "Apply",
      "Done",
    ],
  },
  {
    number: 6,
    id: "import-preview-apply",
    scenarioId: "m72-06-import-apply",
    title: "Open Import…, review preview, then apply and verify",
    sourceFiles: [
      "apps/electron/src/tasks/workspace-dialogs.tsx",
      "apps/electron/src/tasks/import-tasks-dialog.tsx",
    ],
    selectors: [
      "More actions",
      "Import…",
      "Import Tasks",
      "Paste or edit JSON",
      "Import JSON items",
      "Preview import",
      "Import results",
    ],
  },
  {
    number: 7,
    id: "appearance-toggle",
    scenarioId: "m72-07-appearance-toggle",
    title: "Switch appearance with the appearance toggle",
    sourceFiles: [
      "apps/electron/src/shell/appearance.tsx",
      "apps/electron/src/shell/shell.tsx",
    ],
    selectors: [
      "Settings",
      "Appearance",
      "Dark appearance",
      "Light appearance",
    ],
  },
  {
    number: 8,
    id: "quick-add-button",
    scenarioId: "m72-08-quick-add",
    title: "Open Quick add from the visible Quick add button",
    sourceFiles: [
      "apps/electron/src/tasks/workspace-dialogs.tsx",
      "apps/electron/src/tasks/add-task.tsx",
      "apps/electron/src/tasks/quick-add-line.tsx",
    ],
    selectors: ["Quick add", "Title", "Add task"],
  },
  {
    number: 9,
    id: "sidebar-projects-open",
    scenarioId: "m72-09-sidebar-projects",
    title: "Open a Project from the sidebar Projects section",
    sourceFiles: ["apps/electron/src/shell/navigation.tsx"],
    selectors: ["Projects", "All tasks"],
  },
  {
    number: 10,
    id: "planning-header-date",
    scenarioId: "m72-10-planning-date",
    title: "Read the date subtitle in the planning header",
    sourceFiles: [
      "apps/electron/src/shell/shell.tsx",
      "apps/electron/src/tasks/list-signals.ts",
    ],
    selectors: ["shell-eyebrow", "view-title"],
  },
  {
    number: 11,
    id: "group-counts-filtered",
    scenarioId: "m72-11-group-counts",
    title: 'Read each group\'s "N tasks" count after filtering',
    sourceFiles: ["apps/electron/src/tasks/task-list.tsx"],
    selectors: ["task-group", "task-group-heading"],
  },
  {
    number: 12,
    id: "footer-total-visible",
    scenarioId: "m72-12-footer-total",
    title: "Read the footer total for visible results",
    sourceFiles: ["apps/electron/src/tasks/task-list.tsx"],
    selectors: ["task-list-total"],
  },
  {
    number: 13,
    id: "series-create-first-occurrence",
    scenarioId: "m72-13-series-create",
    title:
      "Open Recurrence without live Series -> Create Series -> first Occurrence",
    sourceFiles: [
      "apps/electron/src/tasks/series-recurrence.tsx",
      "apps/electron/src/tasks/series-dialog.tsx",
      "apps/electron/src/tasks/task-editor.tsx",
    ],
    selectors: ["Recurrence", "Create Series", "Back to tasks"],
  },
  {
    number: 14,
    id: "series-edit-preset-save",
    scenarioId: "m72-14-series-save",
    title:
      "Open live editable preset -> change it -> Save Series with expected Version",
    sourceFiles: [
      "apps/electron/src/tasks/series-recurrence.tsx",
      "apps/electron/src/tasks/series-dialog-controls.tsx",
      "apps/electron/src/tasks/series-dialog.tsx",
      "packages/client-core/src/series-rhythm.ts",
    ],
    selectors: ["Recurrence", "Series recurrence", "Tue", "Save Series"],
  },
  {
    number: 15,
    id: "series-skip-occurrence",
    scenarioId: "m72-15-series-skip",
    title:
      "Skip Occurrence from a live Series -> verify Occurrence and successor",
    sourceFiles: [
      "apps/electron/src/tasks/series-recurrence.tsx",
      "apps/electron/src/tasks/series-dialog.tsx",
      "apps/electron/src/tasks/series-dialog-state.ts",
    ],
    selectors: ["Recurrence", "Series recurrence", "Skip Occurrence"],
  },
  {
    number: 16,
    id: "series-custom-rule-skip",
    scenarioId: "m72-16-series-custom",
    title:
      "Open custom COUNT/UNTIL rule -> read RFC 5545 text, disabled edits/Save, and exercise Skip Occurrence",
    sourceFiles: [
      "apps/electron/src/tasks/series-dialog.tsx",
      "apps/electron/src/tasks/series-dialog-state.ts",
      "apps/electron/src/tasks/series-dialog-controls.tsx",
    ],
    selectors: [
      "RFC 5545 · Read only",
      "This custom rule is preserved. Preset editing is unavailable.",
      "Series start",
      "Skip Occurrence",
    ],
  },
];

const step = (
  id: string,
  input: Record<string, unknown>,
  expect: Record<string, unknown>[],
) => ({
  id,
  surface: "electron" as const,
  input,
  expect,
});

const readStep = (id: string, role: string, name: string) =>
  step(id, { kind: "read", role, name }, [{ path: "/kind", value: "read" }]);

const clickStep = (id: string, role: string, name: string) =>
  step(id, { kind: "click", role, name }, [{ path: "/kind", value: "click" }]);

const fillStep = (id: string, role: string, name: string, text: string) =>
  step(id, { kind: "fill", role, name, text }, [
    { path: "/kind", value: "fill" },
  ]);

const fillControlStep = (
  id: string,
  role: string,
  name: string,
  text: string,
) =>
  step(id, { kind: "fill-control", role, name, text }, [
    { path: "/kind", value: "fill-control" },
  ]);

const clickPrefixStep = (
  id: string,
  role: string,
  prefix: string,
  contains?: string,
) =>
  step(
    id,
    {
      kind: "click-prefix",
      role,
      prefix,
      ...(contains !== undefined && { contains }),
    },
    [{ path: "/kind", value: "click-prefix" }],
  );

const waitAbsentStep = (id: string, role: string, name: string) =>
  step(id, { kind: "wait-absent", role, name }, [
    { path: "/kind", value: "wait-absent" },
  ]);

const captureStep = (checkId: M72CheckboxId) =>
  step("capture-evidence", { kind: "capture-check", checkId }, [
    { path: "/kind", value: "capture-check" },
  ]);

const openFiltersSteps = () => [
  clickPrefixStep("open-filters", "button", "Filters"),
  readStep("filters-dialog", "dialog", "Filter tasks"),
  clickStep("show-all-filters", "button", "Show all filters"),
];

export function buildSignInScenario(
  passphrase = M72_FIXTURE_SPEC.passphrase,
): Scenario {
  return decodeScenario({
    id: "m72-00-sign-in",
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: [
      readStep("sign-in-heading", "heading", "Sign in to Todo"),
      fillStep("enter-passphrase", "textbox", "Passphrase", passphrase),
      clickStep("submit-sign-in", "button", "Sign in"),
      clickStep(
        "choose-default-profile",
        "button",
        M72_FIXTURE_SPEC.defaultProfileName,
      ),
      readStep("workspace-heading", "heading", "All tasks"),
    ],
  });
}

function stepsForCheckbox(id: M72CheckboxId): readonly unknown[] {
  const t = M72_FIXTURE_SPEC.tasks;
  switch (id) {
    case "project-filter-select":
      return [
        ...openFiltersSteps(),
        clickPrefixStep("pick-project", "button", M72_FIXTURE_SPEC.projectName),
        clickStep("apply-project-filter", "button", "Apply filters"),
        readStep("alpha-p1-visible", "button", `Open ${t.projectTagP1}`),
        waitAbsentStep("beta-hidden", "button", `Open ${t.otherProject}`),
        clickStep("clear-project-filter", "button", "Clear filters"),
        readStep("beta-restored", "button", `Open ${t.otherProject}`),
        captureStep(id),
      ];
    case "tag-filter-select":
      return [
        ...openFiltersSteps(),
        clickPrefixStep("open-more-filters", "button", "More filters"),
        clickStep("pick-tag", "button", `#${M72_FIXTURE_SPEC.tagName}`),
        clickStep("apply-tag-filter", "button", "Apply filters"),
        readStep("tag-match-visible", "button", `Open ${t.projectTagP1}`),
        waitAbsentStep("non-tag-hidden", "button", `Open ${t.projectOther}`),
        clickStep("clear-tag-filter", "button", "Clear filters"),
        readStep("non-tag-restored", "button", `Open ${t.projectOther}`),
        captureStep(id),
      ];
    case "priority-filter-select":
      return [
        ...openFiltersSteps(),
        clickPrefixStep("pick-priority-p1", "button", "P1", "Do first"),
        clickStep("apply-priority-filter", "button", "Apply filters"),
        readStep("p1-visible", "button", `Open ${t.projectTagP1}`),
        waitAbsentStep("p3-hidden", "button", `Open ${t.projectOther}`),
        clickStep("clear-priority-filter", "button", "Clear filters"),
        readStep("p3-restored", "button", `Open ${t.projectOther}`),
        captureStep(id),
      ];
    case "filters-popover-apply":
      return [
        clickPrefixStep("open-filters-popover", "button", "Filters"),
        readStep("filters-dialog", "dialog", "Filter tasks"),
        fillControlStep("type-filter-word", "combobox", "Type a filter", "p1"),
        clickStep("apply-popover-filter", "button", "Apply filters"),
        readStep("filtered-p1", "button", `Open ${t.projectTagP1}`),
        waitAbsentStep("filtered-out-p2", "button", `Open ${t.otherProject}`),
        clickStep("clear-popover-filter", "button", "Clear filters"),
        readStep("restored-p2", "button", `Open ${t.otherProject}`),
        captureStep(id),
      ];
    case "batch-edit-tasks":
      return [
        clickStep("open-more-actions", "button", "More actions"),
        clickStep("open-batch-edit", "menuitem", "Edit Tasks…"),
        readStep("batch-panel-heading", "heading", "Edit Tasks"),
        clickPrefixStep("select-alpha-backlog", "checkbox", t.projectOther),
        clickPrefixStep("select-beta-task", "checkbox", t.otherProject),
        clickStep("batch-priority-p4", "radio", "P4"),
        clickStep("batch-preview", "button", "Preview"),
        clickStep("batch-apply", "button", "Apply"),
        clickStep("batch-done", "button", "Done"),
        captureStep(id),
      ];
    case "import-preview-apply":
      return [
        clickStep("open-more-for-import", "button", "More actions"),
        clickStep("open-import", "menuitem", "Import…"),
        readStep("import-dialog", "dialog", "Import Tasks"),
        clickStep("import-paste-mode", "button", "Paste or edit JSON"),
        fillStep(
          "import-json-items",
          "textbox",
          "Import JSON items",
          JSON.stringify([M72_FIXTURE_SPEC.importedTask]),
        ),
        clickStep("import-preview-btn", "button", "Preview"),
        readStep("import-preview-heading", "heading", "Preview import"),
        clickStep("import-apply-btn", "button", "Import"),
        readStep("import-results-heading", "heading", "Import results"),
        clickStep("import-done-btn", "button", "Done"),
        readStep(
          "imported-task-row",
          "button",
          `Open ${M72_FIXTURE_SPEC.importedTask.title}`,
        ),
        captureStep(id),
      ];
    case "appearance-toggle":
      return [
        clickPrefixStep("open-settings", "button", "Settings"),
        readStep("appearance-heading", "heading", "Appearance"),
        clickStep("switch-dark", "radio", "Dark appearance"),
        step("verify-dark", { kind: "assert-appearance", expected: "dark" }, [
          { path: "/expected", value: "dark" },
        ]),
        clickStep("switch-light", "radio", "Light appearance"),
        step("verify-light", { kind: "assert-appearance", expected: "light" }, [
          { path: "/expected", value: "light" },
        ]),
        clickPrefixStep("return-all-tasks", "button", "All tasks"),
        readStep("all-tasks-heading", "heading", "All tasks"),
        captureStep(id),
      ];
    case "quick-add-button":
      return [
        clickStep("open-quick-add", "button", "Quick add"),
        readStep("quick-add-bar", "region", "Quick add"),
        fillStep(
          "quick-add-title",
          "textbox",
          "Title",
          M72_FIXTURE_SPEC.quickAddTitle,
        ),
        clickStep("quick-add-submit", "button", "Add task"),
        waitAbsentStep("quick-add-closed", "region", "Quick add"),
        readStep(
          "quick-added-row",
          "button",
          `Open ${M72_FIXTURE_SPEC.quickAddTitle}`,
        ),
        captureStep(id),
      ];
    case "sidebar-projects-open":
      return [
        readStep("projects-nav", "navigation", "Projects"),
        clickPrefixStep(
          "open-alpha-project",
          "button",
          M72_FIXTURE_SPEC.projectName,
        ),
        readStep("alpha-heading", "heading", M72_FIXTURE_SPEC.projectName),
        readStep("alpha-row", "button", `Open ${t.projectTagP1}`),
        waitAbsentStep("beta-excluded", "button", `Open ${t.otherProject}`),
        clickPrefixStep("return-all-from-project", "button", "All tasks"),
        readStep("all-tasks-heading", "heading", "All tasks"),
        captureStep(id),
      ];
    case "planning-header-date":
      return [
        step("verify-planning-eyebrow", { kind: "assert-planning-eyebrow" }, [
          { path: "/kind", value: "assert-planning-eyebrow" },
        ]),
        captureStep(id),
      ];
    case "group-counts-filtered":
      return [
        ...openFiltersSteps(),
        clickPrefixStep(
          "pick-alpha-group-filter",
          "button",
          M72_FIXTURE_SPEC.projectName,
        ),
        clickStep("apply-alpha-group-filter", "button", "Apply filters"),
        step(
          "verify-filtered-group-counts",
          { kind: "assert-group-counts", minGroups: 2 },
          [{ path: "/kind", value: "assert-group-counts" }],
        ),
        clickStep("clear-group-filter", "button", "Clear filters"),
        captureStep(id),
      ];
    case "footer-total-visible":
      return [
        step(
          "verify-full-footer",
          { kind: "assert-footer-total", minTotal: 7 },
          [{ path: "/kind", value: "assert-footer-total" }],
        ),
        ...openFiltersSteps(),
        clickPrefixStep("open-more-for-footer", "button", "More filters"),
        clickStep("pick-urgent-tag", "button", `#${M72_FIXTURE_SPEC.tagName}`),
        clickStep("apply-urgent-filter", "button", "Apply filters"),
        step(
          "verify-narrow-footer",
          { kind: "assert-footer-total", minTotal: 1, maxTotal: 1 },
          [{ path: "/total", value: 1 }],
        ),
        clickStep("clear-footer-filter", "button", "Clear filters"),
        captureStep(id),
      ];
    case "series-create-first-occurrence":
      return [
        clickStep(
          "open-create-series-task",
          "button",
          `Open ${t.createSeries}`,
        ),
        readStep("editor-open", "region", "Edit task"),
        clickStep("open-recurrence", "button", "Recurrence"),
        readStep("create-series-dialog", "dialog", "Create Series"),
        clickStep("submit-create-series", "button", "Create Series"),
        waitAbsentStep("create-series-closed", "dialog", "Create Series"),
        clickStep("back-after-create-series", "button", "Back to tasks"),
        captureStep(id),
      ];
    case "series-edit-preset-save":
      return [
        clickStep(
          "open-editable-series-task",
          "button",
          `Open ${t.editableSeries}`,
        ),
        readStep("editor-open", "region", "Edit task"),
        clickStep("open-recurrence", "button", "Recurrence"),
        readStep("series-dialog", "dialog", "Series recurrence"),
        clickStep("toggle-tuesday", "button", "Tue"),
        clickStep("save-series", "button", "Save Series"),
        waitAbsentStep("series-dialog-closed", "dialog", "Series recurrence"),
        clickStep("back-after-save-series", "button", "Back to tasks"),
        captureStep(id),
      ];
    case "series-skip-occurrence":
      return [
        clickStep("open-skip-series-task", "button", `Open ${t.skipSeries}`),
        readStep("editor-open", "region", "Edit task"),
        clickStep("open-recurrence", "button", "Recurrence"),
        readStep("series-dialog", "dialog", "Series recurrence"),
        clickStep("skip-occurrence", "button", "Skip Occurrence"),
        waitAbsentStep("series-dialog-closed", "dialog", "Series recurrence"),
        clickStep("back-after-skip-series", "button", "Back to tasks"),
        captureStep(id),
      ];
    case "series-custom-rule-skip": {
      const rule = M72_FIXTURE_SPEC.customRrule;
      return [
        clickStep("open-custom-series", "button", `Open ${t.customSeries}`),
        readStep("editor-open", "region", "Edit task"),
        clickStep("open-recurrence", "button", "Recurrence"),
        readStep("series-dialog", "dialog", "Series recurrence"),
        step(
          "verify-custom-rule-controls",
          { kind: "assert-custom-series", expectedRule: rule },
          [{ path: "/expectedRule", value: rule }],
        ),
        clickStep("skip-custom-occurrence", "button", "Skip Occurrence"),
        waitAbsentStep("custom-dialog-closed", "dialog", "Series recurrence"),
        clickStep("back-after-custom-skip", "button", "Back to tasks"),
        captureStep(id),
      ];
    }
  }
}

export function buildM72Scenario(id: M72CheckboxId): Scenario {
  const entry = M72_CHECKBOXES.find((c) => c.id === id);
  if (!entry) throw new Error(`Unknown M7-2 checkbox ${id}`);
  return decodeScenario({
    id: entry.scenarioId,
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: stepsForCheckbox(id),
  });
}

export function buildAllM72Scenarios(): ReadonlyMap<M72CheckboxId, Scenario> {
  return new Map(M72_CHECKBOXES.map((e) => [e.id, buildM72Scenario(e.id)]));
}

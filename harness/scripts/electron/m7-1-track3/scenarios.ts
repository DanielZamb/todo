import { decodeScenario, type Scenario } from "../../../src/scenario.ts";
import { rewriteElectronBoundary } from "../rewrite-task-boundary.ts";
import { TRACK3_BATCH_ROWS, type Track3BatchId } from "./partition.ts";

export type Track3BatchDefinition = {
  readonly id: Track3BatchId;
  readonly title: string;
  readonly ledgerRows: readonly string[];
};

export type Track3ScenarioParams = {
  readonly passphrase?: string | undefined;
  readonly primaryTaskTitle?: string | undefined;
  readonly secondaryTaskTitle?: string | undefined;
  readonly secondaryProfileName?: string | undefined;
  readonly projectName?: string | undefined;
  readonly tagName?: string | undefined;
};

type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

const step = (id: string, input: JsonValue, expectValue: JsonValue) => ({
  id,
  surface: "electron" as const,
  input,
  expect: [{ path: "", value: expectValue }],
});

const readStep = (
  id: string,
  role: string,
  name: string,
  value: JsonValue = null,
) =>
  step(id, { kind: "read", role, name }, { kind: "read", role, name, value });

const clickStep = (id: string, role: string, name: string) =>
  step(id, { kind: "click", role, name }, { kind: "click", role, name });

const fillStep = (id: string, role: string, name: string, text: string) =>
  step(id, { kind: "fill", role, name, text }, { kind: "fill", role, name });

const pressStep = (id: string, key: string, role: string, name: string) =>
  step(
    id,
    { kind: "press", key, role, name },
    { kind: "press", key, role, name },
  );

const customStep = (id: string, input: JsonValue) => step(id, input, input);

export const TRACK3_BATCHES: readonly Track3BatchDefinition[] = [
  {
    id: "m71-t3-signin-and-window",
    title:
      "Owner sign-in, session compatibility, epoch guard, compact/full window bounds, appearance, and preload isolation",
    ledgerRows: TRACK3_BATCH_ROWS["m71-t3-signin-and-window"],
  },
  {
    id: "m71-t3-quick-add-and-list",
    title:
      "Quick add parse/preview/refusal/drafts and planning views, priority groups, metadata, empty state, and Task id copy",
    ledgerRows: TRACK3_BATCH_ROWS["m71-t3-quick-add-and-list"],
  },
  {
    id: "m71-t3-filters-and-search",
    title:
      "Advanced filters, date calendar, Inbox/Status rules, Ready/Blocked/Project/Tag filters, and search shortcut/prefix/failure",
    ledgerRows: TRACK3_BATCH_ROWS["m71-t3-filters-and-search"],
  },
  {
    id: "m71-t3-editor-fields",
    title:
      "Task editor fields, date picker, energy/estimate, project, tags, cancel/close, and conflict projection",
    ledgerRows: TRACK3_BATCH_ROWS["m71-t3-editor-fields"],
  },
  {
    id: "m71-t3-dependencies-graph-drag",
    title:
      "Dependency drag/keyboard alternatives, graph list/diagram/search/Mermaid, batch add/remove, follow-up, and refusals",
    ledgerRows: TRACK3_BATCH_ROWS["m71-t3-dependencies-graph-drag"],
  },
  {
    id: "m71-t3-live-sse-sync",
    title:
      "Live SSE external writes, offline read-only banner, manual reconnect, cursor resume, and Snapshot restore reset",
    ledgerRows: TRACK3_BATCH_ROWS["m71-t3-live-sse-sync"],
  },
];

function defaults(params?: Track3ScenarioParams) {
  return {
    passphrase: params?.passphrase ?? "m71-track3-scratch-only-passphrase",
    primaryTaskTitle: params?.primaryTaskTitle ?? "Track3 Anchor Task",
    secondaryTaskTitle: params?.secondaryTaskTitle ?? "Track3 Companion Task",
    secondaryProfileName: params?.secondaryProfileName ?? "Track3 Work",
    projectName: params?.projectName ?? "Launch",
    tagName: params?.tagName ?? "urgent",
  };
}

function makeSignInAndWindowScenario(params?: Track3ScenarioParams): Scenario {
  const cfg = defaults(params);
  return decodeScenario({
    id: "m71-t3-signin-and-window",
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: [
      customStep("assert-compatibility-banner", {
        kind: "assert-signin-compatibility",
        expectBlocked: true,
      }),
      clickStep("recheck-compatibility", "button", "Check again"),
      fillStep("bad-passphrase", "textbox", "Passphrase", "wrong-passphrase"),
      clickStep("submit-bad-passphrase", "button", "Sign in"),
      fillStep("valid-passphrase", "textbox", "Passphrase", cfg.passphrase),
      clickStep("submit-valid-passphrase", "button", "Sign in"),
      readStep("task-list-loaded", "button", `Open ${cfg.primaryTaskTitle}`),
      customStep("verify-epoch-guard", {
        kind: "assert-credential-epoch",
      }),
      clickStep("enter-compact", "button", "Compact mode"),
      clickStep("compact-open-task", "button", `Open ${cfg.primaryTaskTitle}`),
      clickStep("compact-expand", "button", "Expand window"),
      clickStep("toggle-appearance", "button", "Appearance"),
      customStep("verify-preload-isolation", {
        kind: "assert-preload-boundary",
      }),
      clickStep("sign-out", "button", "Sign out"),
      readStep("returned-to-signin", "heading", "Sign in to Todo"),
    ],
  });
}

function makeQuickAddAndListScenario(params?: Track3ScenarioParams): Scenario {
  const cfg = defaults(params);
  const parseInput = `Draft tomorrow p1 #${cfg.tagName} @${cfg.projectName}`;
  return decodeScenario({
    id: "m71-t3-quick-add-and-list",
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: [
      readStep("signin-heading", "heading", "Sign in to Todo"),
      fillStep("enter-passphrase", "textbox", "Passphrase", cfg.passphrase),
      clickStep("submit-signin", "button", "Sign in"),
      clickStep("open-quick-add", "button", "Quick add"),
      fillStep("quick-add-title", "textbox", "Title", parseInput),
      readStep("quick-add-value", "textbox", "Title", parseInput),
      clickStep("switch-secondary-profile", "button", cfg.secondaryProfileName),
      readStep("secondary-empty", "button", "Quick add"),
      clickStep("return-default-profile", "button", "Default"),
      readStep("retained-draft-value", "textbox", "Title", parseInput),
      clickStep("submit-add-task", "button", "Add task"),
      clickStep("nav-today", "button", "Today"),
      clickStep("nav-all-tasks", "button", "All tasks"),
      clickStep("select-primary", "button", `Open ${cfg.primaryTaskTitle}`),
      clickStep("copy-task-id", "button", "Copy task ID"),
    ],
  });
}

function makeFiltersAndSearchScenario(params?: Track3ScenarioParams): Scenario {
  const cfg = defaults(params);
  return decodeScenario({
    id: "m71-t3-filters-and-search",
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: [
      readStep("signin-heading", "heading", "Sign in to Todo"),
      fillStep("enter-passphrase", "textbox", "Passphrase", cfg.passphrase),
      clickStep("submit-signin", "button", "Sign in"),
      clickStep("open-filters", "button", "Filters"),
      clickStep("filters-apply", "button", "Apply filters"),
      clickStep("nav-inbox", "button", "Inbox"),
      clickStep("open-inbox-filters", "button", "Filters"),
      clickStep("inbox-filters-close", "button", "Close"),
      clickStep("nav-all-tasks", "button", "All tasks"),
      clickStep("clear-all-filters", "button", "Clear filters"),
      pressStep("shortcut-search", "Control+f", "textbox", "Search tasks"),
      fillStep("search-by-prefix", "textbox", "Search tasks", "tk_"),
      readStep("search-value-prefix", "textbox", "Search tasks", "tk_"),
      customStep("assert-search-failure-recovery", {
        kind: "assert-search-failure-retained",
      }),
    ],
  });
}

function makeEditorFieldsScenario(params?: Track3ScenarioParams): Scenario {
  const cfg = defaults(params);
  return decodeScenario({
    id: "m71-t3-editor-fields",
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: [
      readStep("signin-heading", "heading", "Sign in to Todo"),
      fillStep("enter-passphrase", "textbox", "Passphrase", cfg.passphrase),
      clickStep("submit-signin", "button", "Sign in"),
      clickStep("open-task", "button", `Open ${cfg.primaryTaskTitle}`),
      readStep("editor-region", "region", "Edit task"),
      fillStep(
        "edit-title",
        "textbox",
        "Title",
        `${cfg.primaryTaskTitle} Updated`,
      ),
      clickStep("save-edits", "button", "Save changes"),
      customStep("assert-editor-fields-and-dates", {
        kind: "assert-editor-fields",
        project: cfg.projectName,
        tag: cfg.tagName,
      }),
      customStep("assert-conflict-projection-fields", {
        kind: "assert-conflict-projection",
      }),
      clickStep("close-editor", "button", "Back to tasks"),
    ],
  });
}

function makeDependenciesGraphDragScenario(
  params?: Track3ScenarioParams,
): Scenario {
  const cfg = defaults(params);
  return decodeScenario({
    id: "m71-t3-dependencies-graph-drag",
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: [
      readStep("signin-heading", "heading", "Sign in to Todo"),
      fillStep("enter-passphrase", "textbox", "Passphrase", cfg.passphrase),
      clickStep("submit-signin", "button", "Sign in"),
      clickStep("open-task", "button", `Open ${cfg.primaryTaskTitle}`),
      clickStep("open-view-deps", "button", "View Dependencies"),
      clickStep("copy-mermaid", "button", "Copy Mermaid"),
      fillStep(
        "search-graph",
        "textbox",
        "Filter graph tasks",
        cfg.secondaryTaskTitle,
      ),
      clickStep("close-graph", "button", "Close"),
      customStep("assert-drag-and-keyboard-alt", {
        kind: "assert-dependency-drag-equivalence",
      }),
      customStep("assert-dependency-refusals", {
        kind: "assert-dependency-refusals",
      }),
      clickStep("open-batch-deps", "button", "Batch Dependencies"),
      clickStep("close-batch-deps", "button", "Close"),
    ],
  });
}

function makeLiveSseSyncScenario(params?: Track3ScenarioParams): Scenario {
  const cfg = defaults(params);
  return decodeScenario({
    id: "m71-t3-live-sse-sync",
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: [
      readStep("signin-heading", "heading", "Sign in to Todo"),
      fillStep("enter-passphrase", "textbox", "Passphrase", cfg.passphrase),
      clickStep("submit-signin", "button", "Sign in"),
      customStep("assert-external-sse-write", {
        kind: "assert-live-sync",
        action: "external-write",
      }),
      customStep("assert-offline-retention", {
        kind: "assert-live-sync",
        action: "offline-reconnect",
      }),
      clickStep("manual-reconnect", "button", "Reconnect"),
      customStep("assert-restore-cursor-reset", {
        kind: "assert-live-sync",
        action: "restore-boundary",
      }),
    ],
  });
}

export function buildTrack3Scenario(
  batchId: Track3BatchId,
  params?: Track3ScenarioParams,
): Scenario {
  switch (batchId) {
    case "m71-t3-signin-and-window":
      return makeSignInAndWindowScenario(params);
    case "m71-t3-quick-add-and-list":
      return makeQuickAddAndListScenario(params);
    case "m71-t3-filters-and-search":
      return makeFiltersAndSearchScenario(params);
    case "m71-t3-editor-fields":
      return makeEditorFieldsScenario(params);
    case "m71-t3-dependencies-graph-drag":
      return makeDependenciesGraphDragScenario(params);
    case "m71-t3-live-sse-sync":
      return makeLiveSseSyncScenario(params);
  }
}

export function buildAllTrack3Scenarios(
  params?: Track3ScenarioParams,
): ReadonlyMap<Track3BatchId, Scenario> {
  return new Map(
    TRACK3_BATCHES.map((batch) => [
      batch.id,
      buildTrack3Scenario(batch.id, params),
    ]),
  );
}

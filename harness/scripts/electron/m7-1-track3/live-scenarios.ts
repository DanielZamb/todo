import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { Schema } from "effect";
import type { ElectronSession } from "../../../src/electron/driver.ts";
import { decodeScenario, type Scenario } from "../../../src/scenario.ts";
import type { ScenarioDriver } from "../../../src/scenario-runner.ts";
import { createM72ScenarioDriver } from "../m7-2/probes.ts";
import { rewriteElectronBoundary } from "../rewrite-task-boundary.ts";
import { TRACK3_BATCH_ROWS, type Track3BatchId } from "./partition.ts";

export const TRACK3_LIVE_FIXTURE = {
  passphrase: "m71-track3-live-scratch-only-passphrase",
  badPassphrase: "m71-track3-wrong-passphrase",
  defaultProfileName: "Default",
  secondaryProfileName: "Track3 Secondary",
  projectName: "Track3Alpha",
  otherProjectName: "Track3Beta",
  tagName: "urgent",
  tasks: {
    anchor: "Track3 Anchor Task",
    blocker: "Track3 Blocker Task",
    companion: "Track3 Companion Task",
    editorTarget: "Track3 Editor Target",
  },
  quickAdd: {
    parsedInput: "Track3 Quick Add Task p1 #urgent @Track3Alpha",
    createdTitle: "Track3 Quick Add Task",
    addEditTitle: "Track3 Add And Edit Task",
  },
  editorUpdated: {
    title: "Track3 Editor Target Updated",
    description: "Updated description from Track 3 live runner.",
    estimate: "45",
    conflictLocalTitle: "Track3 Local Unsaved Title",
    conflictExternalTitle: "Track3 Editor External Update",
  },
  sseTasks: {
    externalWrite: "Track3 External SSE Task",
    postReconnect: "Track3 Post Reconnect Task",
  },
} as const;

const EXTERNAL_WRITE_ACTIONS = [
  "bump-editor-target",
  "create-sse-task",
  "create-post-reconnect-task",
] as const;
export type Track3ExternalWriteAction = (typeof EXTERNAL_WRITE_ACTIONS)[number];

export type Track3LiveBatchMeta = {
  readonly number: number;
  readonly id: Track3BatchId;
  readonly title: string;
  readonly ledgerRows: readonly string[];
  readonly sourceFiles: readonly string[];
  readonly selectors: readonly string[];
};

const E = "apps/electron/src/";
const src = (csv: string) =>
  csv.split("|").map((p) => (p.startsWith("packages/") ? p : `${E}${p}`));
const batch = (
  number: number,
  id: Track3BatchId,
  title: string,
  files: string,
  selectors: string,
): Track3LiveBatchMeta => ({
  number,
  id,
  title,
  ledgerRows: TRACK3_BATCH_ROWS[id],
  sourceFiles: src(files),
  selectors: selectors.split("|"),
});

export const TRACK3_LIVE_BATCHES: readonly Track3LiveBatchMeta[] = [
  batch(
    1,
    "m71-t3-signin-and-window",
    "Sign-in errors, preload isolation, appearance, compact/expand, sign out",
    "session/access.tsx|shell/navigation.tsx|shell/appearance.tsx|shell/shell.tsx|tasks/task-editor-compact.tsx|tasks/task-editor.tsx|tasks/task-editor-header.tsx|App.tsx",
    "Sign in to Todo|Passphrase|Sign in|All tasks|Settings|Appearance|Dark appearance|Light appearance|Compact mode|What do you want to change?|Back to tasks|Navigate tasks|Expand window|Sign out",
  ),
  batch(
    2,
    "m71-t3-quick-add-and-list",
    "Quick add draft/dependencies/create/add-edit, task id copy, views, project nav",
    "tasks/workspace-dialogs.tsx|tasks/add-task.tsx|tasks/quick-add-line.tsx|tasks/quick-add-depends.tsx|tasks/task-editor.tsx|tasks/task-editor-header.tsx|tasks/task-editor-menu.tsx|shell/empty-state.tsx|tasks/task-list.tsx",
    "Quick add|Title|Depends on|Search dependencies|Add task|Add and edit|Edit task|Task actions|Copy Task id|Back to tasks|Today|Nothing planned for today|task-group",
  ),
  batch(
    3,
    "m71-t3-filters-and-search",
    "Blocked & advanced filters, Inbox status note, mod+k focus shortcut, scoped search clear",
    "search/task-filters.tsx|search/task-filter-lines.tsx|search/task-search.tsx|shell/navigation.tsx",
    "Filters|Filter tasks|Show all filters|Blocked|Apply filters|Clear filters|Inbox|Planning views show open Tasks only.|Cancel|Search tasks|Clear search",
  ),
  batch(
    4,
    "m71-t3-editor-fields",
    "Editor title, description, priority, energy, estimate, Save changes, conflict discard",
    "packages/contract/src/task/display-fields.ts|tasks/task-editor.tsx|tasks/task-editor-header.tsx|tasks/task-details-values.tsx|tasks/task-editor-metadata.tsx|tasks/task-editor-menu.tsx|tasks/task-conflict.tsx",
    "Edit task|Title|Description|P1|Energy |Estimate (minutes)|Save changes|Review conflict|Task actions|Discard changes",
  ),
  batch(
    5,
    "m71-t3-dependencies-graph-drag",
    "Dependencies tab, picker add, batch dependencies modal, graph diagram, details, Mermaid",
    "tasks/task-detail-tabs.tsx|tasks/dependency-summary.tsx|tasks/dependency-dialog.tsx|tasks/batch-depend-dialog.tsx|graph/graph-stage-view.tsx|graph/graph-rail.tsx|graph/graph-story.tsx",
    "Dependencies|Add dependency|Search Tasks in this Profile|Batch…|Batch dependencies|Close Batch dependencies|View Dependencies|Graph details|Copy as Mermaid|Close Dependencies",
  ),
  batch(
    6,
    "m71-t3-live-sse-sync",
    "Live external HTTP write over SSE, manual Reconnect menu action, post-reconnect SSE write",
    "tasks/workspace-dialogs.tsx|tasks/workspace.tsx",
    "More actions|Reconnect",
  ),
];

type StepSpec =
  | readonly ["r", string, string, string, string?]
  | readonly ["c" | "wa", string, string, string]
  | readonly ["f" | "fc", string, string, string, string]
  | readonly ["cp", string, string, string]
  | readonly ["cn", string, string, string, number]
  | readonly [
      "x",
      string,
      Record<string, unknown>,
      (string | undefined)?,
      unknown?,
    ];

const KINDS = {
  r: "read",
  c: "click",
  wa: "wait-absent",
  f: "fill",
  fc: "fill-control",
  cp: "click-prefix",
  cn: "click-nth",
} as const;

function compileSteps(specs: readonly StepSpec[]) {
  return specs.map((s) => {
    if (s[0] === "x") {
      return {
        id: s[1],
        surface: "electron" as const,
        input: s[2],
        expect: [{ path: s[3] ?? "/kind", value: s[4] ?? s[2].kind }],
      };
    }
    const kind = KINDS[s[0]];
    const input =
      s[0] === "f" || s[0] === "fc"
        ? { kind, role: s[2], name: s[3], text: s[4] }
        : s[0] === "cp"
          ? { kind, role: s[2], prefix: s[3] }
          : s[0] === "cn"
            ? { kind, role: s[2], name: s[3], index: s[4] }
            : { kind, role: s[2], name: s[3] };
    const expect =
      s[0] === "r" && s[4] !== undefined
        ? [{ path: "/value", value: s[4] }]
        : [{ path: "/kind", value: kind }];
    return { id: s[1], surface: "electron" as const, input, expect };
  });
}

type SS = StepSpec;
const xt = (id: string, kind: string, x?: Record<string, unknown>): SS => [
  "x",
  id,
  { kind, ...x },
];
const xe = (id: string, kind: string, e: string): SS => [
  "x",
  id,
  { kind, expected: e },
  "/expected",
  e,
];
const xw = (id: string, action: Track3ExternalWriteAction): SS =>
  xt(id, "external-write", { action });
const xd = (id: string, selector: string, contains: string): SS =>
  xt(id, "assert-dom-text", { selector, contains });
const xs = (id: string, key: string, expectedAriaLabel: string): SS =>
  xt(id, "assert-focus-shortcut", { key, expectedAriaLabel });
const xev = (
  id: string,
  expectedTitle: string,
  expectedEstimate: string,
  minVersion: number,
): SS =>
  xt(id, "assert-editor-values", {
    expectedTitle,
    expectedEstimate,
    minVersion,
  });
const op = (id: string, t: string): SS => ["r", id, "button", `Open ${t}`];
const oc = (id: string, t: string): SS => ["c", id, "button", `Open ${t}`];

/** Builds initial sign-in scenario for subset runs starting after Batch 1. */
export function buildTrack3LiveSignInScenario(
  passphrase: string = TRACK3_LIVE_FIXTURE.passphrase,
): Scenario {
  return decodeScenario({
    id: "m71-t3-live-sign-in",
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: compileSteps([
      ["r", "sign-in-heading", "heading", "Sign in to Todo"],
      ["f", "enter-passphrase", "textbox", "Passphrase", passphrase],
      ["c", "submit-sign-in", "button", "Sign in"],
      ["c", "choose-default", "button", TRACK3_LIVE_FIXTURE.defaultProfileName],
      ["r", "workspace-heading", "heading", "All tasks"],
    ]),
  });
}

function stepsForBatch(batchId: Track3BatchId, passphrase: string) {
  const f = TRACK3_LIVE_FIXTURE;
  const t = f.tasks;
  const u = f.editorUpdated;
  const specs: Record<Track3BatchId, readonly StepSpec[]> = {
    "m71-t3-signin-and-window": [
      ["r", "sign-in-heading", "heading", "Sign in to Todo"],
      ["f", "bad-passphrase", "textbox", "Passphrase", f.badPassphrase],
      ["c", "submit-bad", "button", "Sign in"],
      xt("verify-signin-error", "assert-signin-error"),
      ["f", "valid-passphrase", "textbox", "Passphrase", passphrase],
      ["c", "submit-valid", "button", "Sign in"],
      ["c", "choose-default", "button", f.defaultProfileName],
      ["r", "all-tasks-heading", "heading", "All tasks"],
      ["r", "anchor-visible", "button", `Open ${t.anchor}`],
      xt("verify-preload", "assert-preload-boundary"),
      ["cp", "open-settings", "button", "Settings"],
      ["r", "appearance-heading", "heading", "Appearance"],
      ["c", "dark-appearance", "radio", "Dark appearance"],
      xe("assert-dark", "assert-appearance", "dark"),
      ["c", "light-appearance", "radio", "Light appearance"],
      xe("assert-light", "assert-appearance", "light"),
      ["cp", "return-all", "button", "All tasks"],
      ["c", "enter-compact", "button", "Compact mode"],
      xe("assert-compact", "assert-layout-mode", "compact"),
      oc("open-anchor-compact", t.anchor),
      ["r", "compact-question", "heading", "What do you want to change?"],
      ["c", "close-compact-editor", "button", "Back to tasks"],
      ["c", "open-navigate", "button", "Navigate tasks"],
      ["c", "expand-window", "menuitem", "Expand window"],
      xe("assert-full", "assert-layout-mode", "full"),
      ["c", "open-profile-menu", "button", `Profile: ${f.defaultProfileName}`],
      ["c", "click-sign-out", "menuitem", "Sign out"],
      ["r", "returned-signin", "heading", "Sign in to Todo"],
      ["f", "reenter-passphrase", "textbox", "Passphrase", passphrase],
      ["c", "resubmit-signin", "button", "Sign in"],
      ["c", "rechoose-default", "button", f.defaultProfileName],
      ["r", "restored-all-tasks", "heading", "All tasks"],
      xt("capture-evidence", "capture-batch", { batchId }),
    ],
    "m71-t3-quick-add-and-list": [
      ["c", "open-quick-add", "button", "Quick add"],
      ["r", "quick-add-region", "region", "Quick add"],
      ["f", "fill-quick-add", "textbox", "Title", f.quickAdd.parsedInput],
      ["c", "close-quick-add", "button", "Quick add"],
      ["wa", "quick-add-closed", "region", "Quick add"],
      ["c", "reopen-quick-add", "button", "Quick add"],
      ["r", "draft-retained", "textbox", "Title", f.quickAdd.parsedInput],
      ["c", "open-quick-deps", "button", "Depends on"],
      ["r", "quick-deps-search", "combobox", "Search dependencies"],
      xt("close-quick-deps", "dispatch-escape"),
      ["r", "quick-add-parsed", "region", "Parsed task preview"],
      ["c", "submit-quick-add", "button", "Add task"],
      ["wa", "quick-add-submitted", "region", "Quick add"],
      ["r", "created-quick-row", "button", `Open ${f.quickAdd.createdTitle}`],
      ["c", "open-quick-add-edit", "button", "Quick add"],
      ["f", "fill-add-edit", "textbox", "Title", f.quickAdd.addEditTitle],
      ["c", "submit-add-edit", "button", "Add and edit"],
      ["r", "add-edit-editor", "region", "Edit task"],
      ["c", "open-task-actions", "button", "Task actions"],
      ["c", "copy-task-id", "menuitem", "Copy Task id"],
      xt("close-task-actions", "dispatch-escape"),
      ["c", "close-add-edit", "button", "Back to tasks"],
      ["cp", "nav-today", "button", "Today"],
      ["r", "today-empty", "heading", "Nothing planned for today"],
      ["cp", "nav-all-tasks", "button", "All tasks"],
      xt("assert-list-groups", "assert-group-counts", { minGroups: 2 }),
      ["cp", "nav-alpha", "button", f.projectName],
      ["r", "alpha-heading", "heading", f.projectName],
      ["cp", "return-all", "button", "All tasks"],
      ["r", "all-tasks-after-alpha", "heading", "All tasks"],
      xt("capture-evidence", "capture-batch", { batchId }),
    ],
    "m71-t3-filters-and-search": [
      ["cp", "open-filters", "button", "Filters"],
      ["r", "filters-dialog", "dialog", "Filter tasks"],
      ["c", "show-all-filters", "button", "Show all filters"],
      ["c", "pick-blocked", "button", "Blocked"],
      ["c", "apply-blocked", "button", "Apply filters"],
      ["r", "blocked-anchor", "button", `Open ${t.anchor}`],
      ["wa", "ready-hidden", "button", `Open ${t.companion}`],
      ["c", "clear-filters", "button", "Clear filters"],
      ["r", "companion-restored", "button", `Open ${t.companion}`],
      ["cp", "nav-inbox", "button", "Inbox"],
      ["r", "inbox-heading", "main", "Inbox"],
      ["c", "open-inbox-filters", "button", "Filters"],
      ["r", "inbox-filters-dialog", "dialog", "Filter tasks"],
      xd("inbox-note", ".filter-note", "Planning views show open Tasks only."),
      ["c", "cancel-inbox-filters", "button", "Cancel"],
      ["wa", "inbox-filters-closed", "dialog", "Filter tasks"],
      ["cp", "return-all", "button", "All tasks"],
      ["r", "all-tasks-search-ready", "heading", "All tasks"],
      xs("focus-k", "k", "Search tasks"),
      ["fc", "search-companion", "textbox", "Search tasks", "Track3 Companion"],
      op("search-hit-companion", t.companion),
      ["wa", "search-hid-anchor", "button", `Open ${t.anchor}`],
      ["cn", "clear-search-first", "button", "Clear search", 0],
      op("search-restored-anchor", t.anchor),
      xt("capture-evidence", "capture-batch", { batchId }),
    ],
    "m71-t3-editor-fields": [
      oc("open-editor-target", t.editorTarget),
      ["r", "editor-open", "region", "Edit task"],
      ["f", "edit-title", "textbox", "Title", u.title],
      ["f", "edit-description", "textbox", "Description", u.description],
      ["c", "edit-priority-p1", "radio", "P1"],
      ["c", "edit-energy-4", "radio", "Energy 4"],
      ["f", "edit-estimate", "spinbutton", "Estimate (minutes)", u.estimate],
      ["c", "save-editor-fields", "button", "Save changes"],
      op("saved-title-in-list", u.title),
      xev("editor-saved", u.title, u.estimate, 2),
      ["f", "dirty-local-title", "textbox", "Title", u.conflictLocalTitle],
      xw("external-bump", "bump-editor-target"),
      ["c", "save-conflicted", "button", "Save changes"],
      ["r", "conflict-review", "button", "Review conflict"],
      ["c", "open-menu-discard", "button", "Task actions"],
      ["c", "discard-draft", "menuitem", "Discard changes"],
      ["wa", "editor-closed", "region", "Edit task"],
      op("external-update-visible", u.conflictExternalTitle),
      xt("capture-evidence", "capture-batch", { batchId }),
    ],
    "m71-t3-dependencies-graph-drag": [
      oc("open-anchor-deps", t.anchor),
      ["r", "anchor-editor", "region", "Edit task"],
      ["cp", "open-deps-tab", "tab", "Dependencies"],
      xd("assert-blocker-summary", ".dependency-summary", t.blocker),
      ["c", "open-add-dep", "button", "Add dependency"],
      ["r", "dep-picker-search", "textbox", "Search Tasks in this Profile"],
      ["c", "toggle-companion-dep", "checkbox", t.companion],
      xt("dep-settled", "assert-dependency-settled", { title: t.companion }),
      ["c", "open-batch-deps", "button", "Batch…"],
      ["r", "batch-deps-heading", "heading", "Batch dependencies"],
      ["c", "close-batch-deps", "button", "Close Batch dependencies"],
      ["wa", "batch-deps-closed", "heading", "Batch dependencies"],
      ["c", "open-graph-stage", "button", "View Dependencies"],
      xt("graph-open", "assert-graph-view", { expectedRootTitle: t.anchor }),
      ["c", "expand-graph-details", "button", "Graph details"],
      ["c", "copy-mermaid", "button", "Copy as Mermaid"],
      ["c", "close-graph-stage", "button", "Close Dependencies"],
      ["wa", "graph-closed", "button", "Close Dependencies"],
      ["c", "close-anchor-editor", "button", "Back to tasks"],
      ["wa", "anchor-editor-closed", "region", "Edit task"],
      xt("capture-evidence", "capture-batch", { batchId }),
    ],
    "m71-t3-live-sse-sync": [
      xw("external-create-sse", "create-sse-task"),
      op("live-sse-visible", f.sseTasks.externalWrite),
      ["c", "open-more-reconnect", "button", "More actions"],
      ["c", "manual-reconnect", "menuitem", "Reconnect"],
      xw("external-post-reconnect", "create-post-reconnect-task"),
      op("post-reconnect-visible", f.sseTasks.postReconnect),
      xt("capture-evidence", "capture-batch", { batchId }),
    ],
  };
  return compileSteps(specs[batchId]);
}

/** Builds a decoded live scenario for one Track 3 Bucket B batch. */
export function buildTrack3LiveScenario(
  batchId: Track3BatchId,
  passphrase: string = TRACK3_LIVE_FIXTURE.passphrase,
): Scenario {
  return decodeScenario({
    id: batchId,
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: stepsForBatch(batchId, passphrase),
  });
}

/** Builds all 6 decoded Track 3 Bucket B live scenarios keyed by batch id. */
export function buildAllTrack3LiveScenarios(
  passphrase: string = TRACK3_LIVE_FIXTURE.passphrase,
): ReadonlyMap<Track3BatchId, Scenario> {
  return new Map(
    TRACK3_LIVE_BATCHES.map((b) => [
      b.id,
      buildTrack3LiveScenario(b.id, passphrase),
    ]),
  );
}

export const signinErrorProbeExpression = `document.querySelector('.access-error[role="alert"]')?.textContent?.trim() ?? ""`;
export const preloadBoundaryProbeExpression = `(() => ({ hasTodo: typeof window.todo === "object" && window.todo !== null, hasEndpoint: typeof window.todo?.endpoint === "function", hasHttp: typeof window.todo?.http?.open === "function", hasCopy: typeof window.todo?.copyText === "function", noNodeRequire: typeof window.require === "undefined", noNodeProcess: typeof window.process === "undefined" }))()`;
export const layoutModeProbeExpression = `document.querySelector('.todo-shell')?.getAttribute('data-layout') ?? ""`;
export const domTextProbeExpression = (selector: string) =>
  `document.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`;
export const focusShortcutProbeExpression = (key: string) =>
  `(() => { const isApple = /mac|iphone|ipad|ipod/i.test(navigator.platform); document.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, code: "KeyK", metaKey: isApple, ctrlKey: !isApple, bubbles: true, cancelable: true })); return document.activeElement?.getAttribute("aria-label") ?? null; })()`;
export const dispatchEscapeExpression = `(() => { (document.activeElement ?? document).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true })); return true; })()`;
export const editorValuesProbeExpression = `(() => ({ title: document.querySelector('.task-editor-title textarea')?.value ?? null, estimate: document.querySelector('.task-estimate-input')?.value ?? null, versionText: document.querySelector('.task-version')?.textContent?.trim() ?? "" }))()`;
export const dependencySettledProbeExpression = (title: string) =>
  `(() => { const d = document.querySelector('[data-testid="dependency-picker"]'); if (!d) return { ok: false }; const b = d.querySelector('[data-testid="dependency-batch-open"]'); const box = Array.from(d.querySelectorAll('[role="checkbox"]')).find((el) => document.getElementById(el.getAttribute("aria-labelledby") ?? "")?.textContent?.trim() === ${JSON.stringify(title)}); return { ok: box?.getAttribute("aria-checked") === "true" && d.querySelector('[aria-busy="true"]') === null && Boolean(b && !b.hasAttribute("disabled")) }; })()`;
export const graphViewProbeExpression = `(() => { const s = document.querySelector('[data-testid="dependency-graph"]'); return s ? { open: true, rootTitle: s.querySelector('#graph-stage-title')?.textContent?.trim() ?? "", hasSvg: s.querySelector('svg') !== null } : { open: false }; })()`;

const S = Schema.Struct;
const L = Schema.Literal;
const NE = Schema.NonEmptyString;
const LS = Schema.Literals;
const SIMPLE = [
  "assert-signin-error",
  "assert-preload-boundary",
  "dispatch-escape",
] as const;
const decodeCustom = Schema.decodeUnknownSync(
  Schema.Union([
    S({ kind: LS(SIMPLE) }),
    S({ kind: L("assert-layout-mode"), expected: LS(["compact", "full"]) }),
    S({ kind: L("assert-dom-text"), selector: NE, contains: NE }),
    S({ kind: L("assert-focus-shortcut"), key: NE, expectedAriaLabel: NE }),
    S({
      kind: L("assert-editor-values"),
      expectedTitle: NE,
      expectedEstimate: NE,
      minVersion: Schema.Int,
    }),
    S({ kind: L("assert-dependency-settled"), title: NE }),
    S({ kind: L("assert-graph-view"), expectedRootTitle: NE }),
    S({ kind: L("external-write"), action: LS(EXTERNAL_WRITE_ACTIONS) }),
    S({ kind: L("capture-batch"), batchId: NE }),
  ]),
  { onExcessProperty: "error" },
);

export type Track3LiveDriverHooks = {
  readonly waitMs?: number | undefined;
  readonly evaluateDom: (expr: string, signal: AbortSignal) => Promise<unknown>;
  readonly onExternalWrite: (
    action: Track3ExternalWriteAction,
    signal: AbortSignal,
  ) => Promise<void>;
  readonly onCaptureBatch?:
    | ((batchId: string) => Promise<void> | void)
    | undefined;
};

const PRELOAD_KEYS =
  "hasTodo,hasEndpoint,hasHttp,hasCopy,noNodeRequire,noNodeProcess".split(",");
const verNum = (text?: string) =>
  Number(/Version\s+(\d+)/u.exec(text ?? "")?.[1] ?? 0);

/** Scenario driver extending M7-2 DOM/AX probes for all 6 Track 3 Bucket B batches. */
export function createTrack3LiveDriver(
  hooks: Track3LiveDriverHooks,
): ScenarioDriver<ElectronSession> {
  const waitMs = hooks.waitMs ?? 8_000;
  const m72 = createM72ScenarioDriver({
    waitMs,
    evaluateDom: hooks.evaluateDom,
  });

  async function poll<A>(
    expr: string,
    signal: AbortSignal,
    check: (v: unknown) => A | false,
    label: string,
  ): Promise<A> {
    const end = performance.now() + waitMs;
    while (true) {
      signal.throwIfAborted();
      const val = await hooks.evaluateDom(expr, signal);
      const out = check(val);
      if (out !== false) return out;
      if (performance.now() >= end)
        throw new Error(`${label}: ${JSON.stringify(val)}`);
      await delay(25, undefined, { signal });
    }
  }

  return async (context) => {
    const raw = context.input;
    if (!raw || typeof raw !== "object" || !("kind" in raw))
      return await m72(context);
    let step: ReturnType<typeof decodeCustom>;
    try {
      step = decodeCustom(raw);
    } catch {
      return await m72(context);
    }
    const { signal } = context;
    const ok = <A>(
      expr: string,
      check: (v: unknown) => A | false,
      label: string = step.kind,
    ) => poll(expr, signal, check, label);

    switch (step.kind) {
      case "assert-signin-error":
        return ok(signinErrorProbeExpression, (v) =>
          typeof v === "string" && v.length > 0
            ? { kind: step.kind, text: v }
            : false,
        );
      case "assert-preload-boundary": {
        const out = (await hooks.evaluateDom(
          preloadBoundaryProbeExpression,
          signal,
        )) as Record<string, unknown>;
        for (const k of PRELOAD_KEYS)
          assert.equal(out?.[k], true, `Preload check failed: ${k}`);
        return { kind: step.kind };
      }
      case "assert-layout-mode":
        return ok(layoutModeProbeExpression, (v) =>
          v === step.expected
            ? { kind: step.kind, expected: step.expected }
            : false,
        );
      case "assert-dom-text":
        return ok(
          domTextProbeExpression(step.selector),
          (v) =>
            typeof v === "string" && v.includes(step.contains)
              ? { kind: step.kind, selector: step.selector }
              : false,
          step.selector,
        );
      case "assert-focus-shortcut":
        await hooks.evaluateDom(focusShortcutProbeExpression(step.key), signal);
        return ok(
          `document.activeElement?.getAttribute("aria-label") ?? null`,
          (v) =>
            v === step.expectedAriaLabel
              ? { kind: step.kind, key: step.key }
              : false,
        );
      case "dispatch-escape":
        await hooks.evaluateDom(dispatchEscapeExpression, signal);
        return { kind: step.kind };
      case "assert-editor-values":
        return ok(editorValuesProbeExpression, (v) => {
          const p = v as {
            title?: string;
            estimate?: string;
            versionText?: string;
          };
          const ver = verNum(p?.versionText);
          return p?.title === step.expectedTitle &&
            p?.estimate === step.expectedEstimate &&
            ver >= step.minVersion
            ? { kind: step.kind, ver }
            : false;
        });
      case "assert-dependency-settled":
        return ok(dependencySettledProbeExpression(step.title), (v) =>
          (v as { ok?: boolean })?.ok
            ? { kind: step.kind, title: step.title }
            : false,
        );
      case "assert-graph-view":
        return ok(graphViewProbeExpression, (v) => {
          const g = v as {
            open?: boolean;
            rootTitle?: string;
            hasSvg?: boolean;
          };
          return g?.open && g.rootTitle === step.expectedRootTitle && g.hasSvg
            ? { kind: step.kind }
            : false;
        });
      case "external-write":
        await hooks.onExternalWrite(step.action, signal);
        return { kind: step.kind, action: step.action };
      case "capture-batch":
        await hooks.onCaptureBatch?.(step.batchId);
        return { kind: step.kind, batchId: step.batchId };
    }
  };
}

import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import {
  captureHistory,
  editorVersionExpression,
  historyExpression,
  readEditorVersion,
  readHistoryCapture,
} from "../scripts/electron/rewrite-history-observation.ts";
import type { ChromiumCommands } from "../src/electron/chromium.ts";
import {
  type AccessibleElement,
  type ElectronSession,
  electronDriver,
} from "../src/electron/driver.ts";
import { loadScenario } from "../src/scenario.ts";
import { runScenario, type ScenarioDriver } from "../src/scenario-runner.ts";
import { withScratch } from "../src/scratch.ts";

const EDITED_TITLE = "M48 History card edited";
const CREATED_TITLE = "M48 History card fixture";
const TIMESTAMP = "2026-01-01T00:00:00.000Z";

type Stage =
  | "signed-out"
  | "all-empty"
  | "scheduled-empty"
  | "quick-add-open"
  | "scheduled-after-create"
  | "all-with-task"
  | "editor-v1"
  | "editor-v2"
  | "menu-v2"
  | "editor-v3"
  | "wide-history-tab"
  | "wide-history-full"
  | "editor-returned"
  | "compact-overview"
  | "compact-history";

function png(width: number, height: number) {
  const bytes = Buffer.alloc(24);
  Buffer.from("89504e470d0a1a0a", "hex").copy(bytes);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

function absoluteTime(timestamp: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "full",
    timeStyle: "long",
  }).format(new Date(timestamp));
}

function historyPresentation(layout: "wide" | "compact") {
  const cards = ["Completed", "Edited", "Created"].map((label) => ({
    label,
    relative: "Just now",
    timestamp: TIMESTAMP,
    absolute: absoluteTime(TIMESTAMP),
    tooltipMatches: true,
    rawOutcomeVisible: false,
  }));
  return layout === "wide"
    ? {
        layout: "full",
        width: 1100,
        height: 718,
        scale: 2,
        viewWidth: 678,
        besideDetails: {
          detailWidth: 420,
          recordLeftOfDetail: true,
          listHidden: true,
        },
        cards,
      }
    : {
        layout: "compact",
        width: 393,
        height: 426,
        scale: 2,
        viewWidth: 393,
        cards,
      };
}

function elementsFor(
  stage: Stage,
  createdTitle: string,
  editedTitle: string,
): AccessibleElement[] {
  if (stage === "signed-out") {
    return [
      { role: "heading", name: "Sign in to Todo" },
      { role: "textbox", name: "Passphrase", node: 1 },
      { role: "button", name: "Sign in", node: 2 },
    ];
  }
  const baseWide: AccessibleElement[] = [
    { role: "button", name: "Quick add", node: 3 },
    { role: "button", name: "Compact mode", node: 4 },
  ];
  if (stage === "all-empty") {
    return [
      ...baseWide,
      { role: "button", name: "Scheduled 0", node: 17 },
      // Empty All tasks view also renders an EmptyState CTA with name "Quick add".
      { role: "button", name: "Quick add", node: 18 },
    ];
  }
  if (stage === "scheduled-empty") {
    return [
      ...baseWide,
      { role: "button", name: "All tasks 0", node: 19 },
      { role: "button", name: "Open Inbox", node: 20 },
    ];
  }
  if (stage === "quick-add-open") {
    return [
      ...baseWide,
      { role: "region", name: "Quick add" },
      { role: "textbox", name: "Title", node: 5 },
      { role: "button", name: "Add task", node: 6 },
    ];
  }
  if (stage === "scheduled-after-create") {
    return [
      ...baseWide,
      { role: "button", name: "All tasks 1", node: 21 },
      { role: "button", name: "Open Inbox", node: 20 },
    ];
  }
  if (stage === "all-with-task") {
    return [
      ...baseWide,
      { role: "button", name: `Open ${createdTitle}`, node: 7 },
    ];
  }
  const editorHeader: AccessibleElement[] = [
    ...baseWide,
    { role: "button", name: `Open ${createdTitle}`, node: 7 },
    { role: "region", name: "Edit task" },
    { role: "textbox", name: "Title", node: 8 },
    { role: "button", name: "Save changes", node: 9 },
    { role: "button", name: "Task actions", node: 10 },
    { role: "tab", name: "History", node: 11 },
  ];
  if (stage === "editor-v1" || stage === "editor-v2") return editorHeader;
  if (stage === "menu-v2") {
    return [
      ...editorHeader,
      { role: "menuitem", name: "Complete task", node: 12 },
    ];
  }
  if (stage === "editor-v3" || stage === "editor-returned") {
    return editorHeader;
  }
  const historyContent: AccessibleElement[] = [
    { role: "list", name: "History entries" },
    { role: "StaticText", name: "Completed" },
    { role: "StaticText", name: "Edited" },
    { role: "StaticText", name: "Created" },
  ];
  if (stage === "wide-history-tab") {
    return [
      ...editorHeader,
      { role: "button", name: "Open History view", node: 13 },
      ...historyContent,
    ];
  }
  if (stage === "wide-history-full") {
    // R2 split pane renders HistoryView in .shell-record beside HistoryPanel in .shell-detail,
    // plus <dt>Created</dt> in Wide stats: reading list/labels here MUST fail as Ambiguous!
    return [
      ...editorHeader,
      { role: "button", name: "Open History view", node: 13 },
      { role: "button", name: "Back to Tasks", node: 14 },
      { role: "heading", name: editedTitle },
      { role: "StaticText", name: "Created" },
      ...historyContent,
      ...historyContent,
    ];
  }
  if (stage === "compact-overview") {
    return [
      { role: "button", name: "Quick add", node: 3 },
      { role: "button", name: "History", node: 15 },
    ];
  }
  return [
    { role: "button", name: "Back to Task", node: 16 },
    { role: "heading", name: editedTitle },
    ...historyContent,
  ];
}

function runMockElectronScenario(
  scenario: unknown,
  home: string,
  waitMs = 200,
) {
  let stage: Stage = "signed-out";
  let quickTitle = "";
  let draftTitle = CREATED_TITLE;

  const command: ChromiumCommands = async (method, params) => {
    if (method === "Runtime.evaluate") {
      const expr = (params as { expression: string }).expression;
      if (expr === editorVersionExpression) {
        if (stage === "editor-v2")
          return { result: { value: "open · Version 2" } };
        if (stage === "editor-v3")
          return { result: { value: "done · Version 3" } };
        return { result: { value: null } };
      }
      if (expr === historyExpression) {
        return {
          result: {
            value:
              stage === "wide-history-full"
                ? historyPresentation("wide")
                : historyPresentation("compact"),
          },
        };
      }
    }
    if (method === "Page.captureScreenshot") {
      const shot =
        stage === "wide-history-full" ? png(2200, 1436) : png(786, 852);
      return { data: shot.toString("base64") };
    }
    throw new Error(`Unexpected CDP command: ${method}`);
  };

  const windowSession: ElectronSession = {
    window: {
      elements: async () => elementsFor(stage, CREATED_TITLE, draftTitle),
      fill: async (node, text) => {
        if (stage === "signed-out" && node === 1) return;
        if (stage === "quick-add-open" && node === 5) {
          quickTitle = text;
          return;
        }
        if (stage === "editor-v1" && node === 8) {
          draftTitle = text;
          return;
        }
        throw new Error(`Unexpected fill at stage=${stage} node=${node}`);
      },
      click: async (node) => {
        if (stage === "signed-out" && node === 2) stage = "all-empty";
        else if (stage === "all-empty" && node === 17)
          stage = "scheduled-empty";
        else if (stage === "scheduled-empty" && node === 3)
          stage = "quick-add-open";
        else if (
          stage === "quick-add-open" &&
          node === 6 &&
          quickTitle === CREATED_TITLE
        )
          stage = "scheduled-after-create";
        else if (stage === "scheduled-after-create" && node === 21)
          stage = "all-with-task";
        else if (stage === "all-with-task" && node === 7) stage = "editor-v1";
        else if (stage === "editor-v1" && node === 9) stage = "editor-v2";
        else if (stage === "editor-v2" && node === 10) stage = "menu-v2";
        else if (stage === "menu-v2" && node === 12) stage = "editor-v3";
        else if (stage === "editor-v3" && node === 11)
          stage = "wide-history-tab";
        else if (stage === "wide-history-tab" && node === 13)
          stage = "wide-history-full";
        else if (stage === "wide-history-full" && node === 14)
          stage = "editor-returned";
        else if (stage === "editor-returned" && node === 4)
          stage = "compact-overview";
        else if (stage === "compact-overview" && node === 15)
          stage = "compact-history";
        else throw new Error(`Unexpected click at stage=${stage} node=${node}`);
      },
    },
  };

  const desktop = electronDriver(waitMs);
  const driver: ScenarioDriver<ElectronSession> = async (context) => {
    const input = context.input;
    const kind =
      input && typeof input === "object" && "kind" in input
        ? input.kind
        : undefined;
    if (kind === "editor-version") {
      const expected = readEditorVersion(input);
      await desktop({
        ...context,
        input: { kind: "read", role: "region", name: "Edit task" },
      });
      const res = (await command(
        "Runtime.evaluate",
        { expression: editorVersionExpression },
        context.signal,
      )) as { result: { value: unknown } };
      if (res.result.value !== expected.text) {
        throw new Error(
          `Expected ${expected.text}, got ${String(res.result.value)}`,
        );
      }
      return { kind: "editor-version", text: expected.text };
    }
    if (kind === "capture-history") {
      const { layout } = readHistoryCapture(input);
      return captureHistory({
        command,
        layout,
        home,
        signal: context.signal,
        report() {},
      });
    }
    return desktop(context);
  };

  return runScenario(scenario, {
    withSession: (use) => use(windowSession),
    drivers: { electron: driver },
  });
}

describe("m48-electron-task-history Scenario contract", () => {
  it("runs all 33 steps end-to-end against live-matching AXTree states and captures Wide + Compact PNGs", async () => {
    const scenario = await loadScenario(
      new URL("../scenarios/m48-electron-task-history.json", import.meta.url),
    );
    await withScratch("m48-scenario", async (home) => {
      const result = await runMockElectronScenario(scenario, home);
      expect(result.kind).toBe("passed");
      expect(result.steps).toHaveLength(33);
      expect(
        result.steps.find(({ id }) => id === "open-scheduled")?.observed,
      ).toEqual({
        kind: "click",
        role: "button",
        name: "Scheduled 0",
      });
      expect(
        result.steps.find(({ id }) => id === "open-add")?.observed,
      ).toEqual({
        kind: "click",
        role: "button",
        name: "Quick add",
      });
      expect(
        result.steps.find(({ id }) => id === "quick-add-bar")?.observed,
      ).toEqual({
        kind: "read",
        role: "region",
        name: "Quick add",
        value: null,
      });
      expect(
        result.steps.find(({ id }) => id === "open-all-tasks")?.observed,
      ).toEqual({
        kind: "click",
        role: "button",
        name: "All tasks 1",
      });
      expect(
        result.steps.find(({ id }) => id === "history-tab")?.observed,
      ).toEqual({
        kind: "click",
        role: "tab",
        name: "History",
      });
      expect(
        result.steps.find(({ id }) => id === "open-history")?.observed,
      ).toEqual({
        kind: "click",
        role: "button",
        name: "Open History view",
      });
      expect(readFileSync(`${home}/history-wide.png`).length).toBe(24);
      expect(readFileSync(`${home}/history-compact.png`).length).toBe(24);
      expect(EDITED_TITLE).toBe("M48 History card edited");
    });
  });

  it("rejects empty All tasks Quick add ambiguity and obsolete Add task modal dialog", async () => {
    const scenario = await loadScenario(
      new URL("../scenarios/m48-electron-task-history.json", import.meta.url),
    );
    await withScratch("m48-negative", async (home) => {
      const withoutScheduled = {
        ...scenario,
        steps: scenario.steps.filter(({ id }) => id !== "open-scheduled"),
      };
      const ambiguous = await runMockElectronScenario(
        withoutScheduled,
        home,
        25,
      );
      expect(ambiguous.kind).toBe("failed");
      if (ambiguous.kind === "failed") {
        expect(ambiguous.failure.kind).toBe("driver");
        if (ambiguous.failure.kind === "driver") {
          expect(ambiguous.failure.step).toBe("open-add");
          expect(ambiguous.failure.message).toContain(
            'Ambiguous role "button" and name "Quick add" (2 matches)',
          );
        }
      }

      const withLegacyDialog = {
        ...scenario,
        steps: scenario.steps.map((step) =>
          step.id === "quick-add-bar"
            ? {
                ...step,
                input: { kind: "read", role: "dialog", name: "Add task" },
                expect: [
                  {
                    path: "",
                    value: {
                      kind: "read",
                      role: "dialog",
                      name: "Add task",
                      value: null,
                    },
                  },
                ],
              }
            : step,
        ),
      };
      const staleDialog = await runMockElectronScenario(
        withLegacyDialog,
        home,
        25,
      );
      expect(staleDialog.kind).toBe("failed");
      if (staleDialog.kind === "failed") {
        expect(staleDialog.failure.kind).toBe("driver");
        if (staleDialog.failure.kind === "driver") {
          expect(staleDialog.failure.step).toBe("quick-add-bar");
          expect(staleDialog.failure.message).toContain(
            'Missing role "dialog" and name "Add task"',
          );
        }
      }
    });
  });

  it("matches every live Electron renderer label, role text, and DOM selector on disk", () => {
    const root = new URL("../../", import.meta.url);
    const read = (path: string) => readFileSync(new URL(path, root), "utf8");

    const access = read("apps/electron/src/session/access.tsx");
    expect(access).toContain('"Sign in to Todo"');
    expect(access).toContain('"Passphrase"');
    expect(access).toContain("Sign in\n");

    const dialogs = read("apps/electron/src/tasks/workspace-dialogs.tsx");
    const quickAddFn = dialogs.slice(
      dialogs.indexOf("export function WorkspaceQuickAddButton"),
    );
    expect(quickAddFn).toContain('"Quick add"');
    expect(quickAddFn).not.toContain('"Add task"');

    const emptyState = read("apps/electron/src/shell/empty-state.tsx");
    expect(emptyState).toContain('ctaLabel: "Quick add"');
    expect(emptyState).toContain('ctaLabel: "Open Inbox"');

    const navigation = read("apps/electron/src/shell/navigation.tsx");
    expect(navigation).toContain('all: "All tasks"');
    expect(navigation).toContain('scheduled: "Scheduled"');
    expect(navigation).toContain("<span>{label}</span>");

    const addTask = read("apps/electron/src/tasks/add-task.tsx");
    expect(addTask).toContain('aria-label="Quick add"');
    expect(addTask).toContain(
      '<label htmlFor="quick-title" className="sr-only">',
    );
    expect(addTask).toContain("Title\n");
    const quickAddLine = read("apps/electron/src/tasks/quick-add-line.tsx");
    expect(quickAddLine).toContain("Add task\n");

    const taskRow = read("apps/electron/src/tasks/task-row.tsx");
    expect(taskRow).toMatch(/aria-label=\{`Open \$\{title\}`\}/);

    const editor = read("apps/electron/src/tasks/task-editor.tsx");
    const editorHeader = read("apps/electron/src/tasks/task-editor-header.tsx");
    expect(editor).toContain('aria-labelledby="task-editor-title"');
    expect(editorHeader).toContain("Edit task\n");
    expect(editorHeader).toContain('className="task-version"');
    expect(editor).toContain('label="Save changes"');

    const editorMenu = read("apps/electron/src/tasks/task-editor-menu.tsx");
    expect(editorMenu).toContain('aria-label="Task actions"');
    expect(editorMenu).toContain('complete: "Complete task"');

    const detailTabs = read("apps/electron/src/tasks/task-detail-tabs.tsx");
    expect(detailTabs).toContain('<TabsTab value="history">History</TabsTab>');
    expect(detailTabs).toContain('aria-label="Open History view"');

    const historyView = read("apps/electron/src/tasks/history-view.tsx");
    expect(historyView).toContain('aria-label="Task History"');
    expect(historyView).toContain('data-layout={compact ? "compact" : "full"}');
    expect(historyView).toContain('aria-label="History entries"');
    expect(historyView).toContain('<ol className="history-records"');
    expect(historyView).toContain('"Back to Tasks"');

    const historyRecord = read("apps/electron/src/tasks/history-record.tsx");
    expect(historyRecord).toContain('TaskCreated: "Created"');
    expect(historyRecord).toContain('TaskEdited: "Edited"');
    expect(historyRecord).toContain('TaskCompleted: "Completed"');

    const shell = read("apps/electron/src/shell/shell.tsx");
    expect(shell).toContain('aria-label="Compact mode"');
    expect(shell).toContain('className="shell-record"');
    expect(shell).toContain('className="shell-detail"');
    expect(shell).toContain('className="shell-pane');

    const fields = read("apps/electron/src/tasks/task-editor-fields.ts");
    expect(fields).toContain('history: { label: "History"');
    const compact = read("apps/electron/src/tasks/task-editor-compact.tsx");
    expect(compact).toContain("aria-label={option.label}");
  });
});

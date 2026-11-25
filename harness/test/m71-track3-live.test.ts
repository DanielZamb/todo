import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import {
  FORBIDDEN_M69_PORTS,
  validateM69Config,
} from "../scripts/electron/m6-9/driver.ts";
import {
  buildTrack3LiveReport,
  parseTrack3LiveCliArgs,
} from "../scripts/electron/m7-1-track3/live-report.ts";
import {
  buildAllTrack3LiveScenarios,
  buildTrack3LiveSignInScenario,
  createTrack3LiveDriver,
  dependencySettledProbeExpression,
  dispatchEscapeExpression,
  domTextProbeExpression,
  editorValuesProbeExpression,
  focusShortcutProbeExpression,
  graphViewProbeExpression,
  layoutModeProbeExpression,
  preloadBoundaryProbeExpression,
  signinErrorProbeExpression,
  TRACK3_LIVE_BATCHES,
  TRACK3_LIVE_FIXTURE,
  type Track3ExternalWriteAction,
} from "../scripts/electron/m7-1-track3/live-scenarios.ts";
import { TRACK3_BATCH_ROWS } from "../scripts/electron/m7-1-track3/partition.ts";
import {
  appearanceProbeExpression,
  groupCountsProbeExpression,
} from "../scripts/electron/m7-2/probes.ts";
import type {
  AccessibleElement,
  ElectronWindow,
} from "../src/electron/driver.ts";
import { runScenario } from "../src/scenario-runner.ts";

const repoRoot = new URL("../../", import.meta.url);
const readSource = (rel: string) =>
  readFileSync(new URL(rel, repoRoot), "utf8");

function buildMockElements(state: {
  signedIn: boolean;
  signingInStep: "form" | "choose";
  compact: boolean;
  quickAddOpen: boolean;
  quickAddDraft: string;
  quickAddTitleCreated: boolean;
  addEditCreated: boolean;
  blockedFiltered: boolean;
  filterModalOpen: boolean;
  batchDepsOpen: boolean;
  graphOpen: boolean;
  searchQuery: string;
  editorOpen: "none" | "anchor" | "target" | "addEdit";
  editorTitle: string;
  editorSaved: boolean;
  conflictVisible: boolean;
  externalSseCreated: boolean;
  postReconnectCreated: boolean;
}): AccessibleElement[] {
  const t = TRACK3_LIVE_FIXTURE.tasks;
  if (!state.signedIn) {
    const out: AccessibleElement[] = [
      { role: "heading", name: "Sign in to Todo", value: null },
      { role: "textbox", name: "Passphrase", value: "" },
      { role: "button", name: "Sign in", value: null },
    ];
    if (state.signingInStep === "choose") {
      out.push(
        {
          role: "button",
          name: TRACK3_LIVE_FIXTURE.defaultProfileName,
          value: null,
        },
        {
          role: "button",
          name: TRACK3_LIVE_FIXTURE.secondaryProfileName,
          value: null,
        },
      );
    }
    return out.map((e, i) => ({ ...e, node: i + 1 }));
  }

  const elements: AccessibleElement[] = [
    { role: "heading", name: "All tasks", value: null },
    { role: "heading", name: "Today", value: null },
    { role: "heading", name: "Nothing planned for today", value: null },
    { role: "main", name: "Inbox", value: null },
    { role: "heading", name: "Inbox", value: null },
    {
      role: "heading",
      name: TRACK3_LIVE_FIXTURE.projectName,
      value: null,
    },
    { role: "heading", name: "Appearance", value: null },
    { role: "radio", name: "Dark appearance", value: null },
    { role: "radio", name: "Light appearance", value: null },
    { role: "button", name: "Settings", value: null },
    { role: "button", name: "All tasks 4", value: null },
    { role: "button", name: "Today 0", value: null },
    { role: "button", name: "Inbox 4", value: null },
    {
      role: "button",
      name: `${TRACK3_LIVE_FIXTURE.projectName} 1`,
      value: null,
    },
    {
      role: "button",
      name: `Profile: ${TRACK3_LIVE_FIXTURE.defaultProfileName}`,
      value: null,
    },
    { role: "menuitem", name: "Sign out", value: null },
    { role: "button", name: "Compact mode", value: null },
    { role: "button", name: "Navigate tasks", value: null },
    { role: "menuitem", name: "Expand window", value: null },
    { role: "button", name: "Quick add", value: null },
    { role: "button", name: "Filters", value: null },
    { role: "button", name: "Clear filters", value: null },
    { role: "textbox", name: "Search tasks", value: state.searchQuery },
    // Duplicate Clear search buttons (toolbar + graph rail) per L3-ESC-05
    { role: "button", name: "Clear search", value: null },
    { role: "button", name: "Clear search", value: null },
    { role: "button", name: "More actions", value: null },
    { role: "menuitem", name: "Reconnect", value: null },
    { role: "button", name: `Open ${t.anchor}`, value: null },
    {
      role: "button",
      name: `Open ${
        state.editorSaved
          ? TRACK3_LIVE_FIXTURE.editorUpdated.conflictExternalTitle
          : state.editorTitle
      }`,
      value: null,
    },
  ];
  if (state.filterModalOpen) {
    elements.push(
      { role: "dialog", name: "Filter tasks", value: null },
      { role: "button", name: "Show all filters", value: null },
      { role: "button", name: "Blocked", value: null },
      { role: "button", name: "Apply filters", value: null },
      { role: "button", name: "Cancel", value: null },
    );
  }
  if (!state.blockedFiltered && state.searchQuery === "") {
    elements.push({
      role: "button",
      name: `Open ${t.companion}`,
      value: null,
    });
  } else if (state.searchQuery.includes("Companion")) {
    elements.push({
      role: "button",
      name: `Open ${t.companion}`,
      value: null,
    });
    const idx = elements.findIndex((e) => e.name === `Open ${t.anchor}`);
    if (idx >= 0) elements.splice(idx, 1);
  }
  if (state.quickAddOpen) {
    elements.push(
      { role: "region", name: "Quick add", value: null },
      { role: "region", name: "Parsed task preview", value: null },
      { role: "textbox", name: "Title", value: state.quickAddDraft },
      { role: "button", name: "Depends on", value: null },
      { role: "combobox", name: "Search dependencies", value: "" },
      { role: "button", name: "Add task", value: null },
      { role: "button", name: "Add and edit", value: null },
    );
  }
  if (state.quickAddTitleCreated) {
    elements.push({
      role: "button",
      name: `Open ${TRACK3_LIVE_FIXTURE.quickAdd.createdTitle}`,
      value: null,
    });
  }
  if (state.addEditCreated) {
    elements.push({
      role: "button",
      name: `Open ${TRACK3_LIVE_FIXTURE.quickAdd.addEditTitle}`,
      value: null,
    });
  }
  if (state.editorOpen !== "none") {
    elements.push(
      { role: "region", name: "Edit task", value: null },
      { role: "button", name: "Back to tasks", value: null },
      { role: "button", name: "Task actions", value: null },
      { role: "menuitem", name: "Copy Task id", value: null },
      { role: "menuitem", name: "Discard changes", value: null },
      { role: "textbox", name: "Title", value: state.editorTitle },
      { role: "textbox", name: "Description", value: "" },
      { role: "radio", name: "P1", value: null },
      { role: "radio", name: "Energy 4", value: null },
      { role: "spinbutton", name: "Estimate (minutes)", value: "" },
      { role: "button", name: "Save changes", value: null },
      { role: "tab", name: "Dependencies 1", value: null },
      { role: "button", name: "Add dependency", value: null },
      { role: "textbox", name: "Search Tasks in this Profile", value: "" },
      { role: "checkbox", name: t.companion, value: null },
      { role: "button", name: "Batch…", value: null },
      { role: "button", name: "View Dependencies", value: null },
    );
    if (state.batchDepsOpen) {
      elements.push(
        { role: "heading", name: "Batch dependencies", value: null },
        { role: "button", name: "Close Batch dependencies", value: null },
      );
    }
    if (state.graphOpen) {
      elements.push(
        { role: "button", name: "Graph details", value: null },
        { role: "button", name: "Copy as Mermaid", value: null },
        { role: "button", name: "Close Dependencies", value: null },
      );
    }
    if (state.compact) {
      elements.push({
        role: "heading",
        name: "What do you want to change?",
        value: null,
      });
    }
    if (state.conflictVisible) {
      elements.push({ role: "button", name: "Review conflict", value: null });
    }
  }
  if (state.externalSseCreated) {
    elements.push({
      role: "button",
      name: `Open ${TRACK3_LIVE_FIXTURE.sseTasks.externalWrite}`,
      value: null,
    });
  }
  if (state.postReconnectCreated) {
    elements.push({
      role: "button",
      name: `Open ${TRACK3_LIVE_FIXTURE.sseTasks.postReconnect}`,
      value: null,
    });
  }
  return elements.map((e, i) => ({ ...e, node: i + 1 }));
}

describe("M7-1 Track 3 Bucket B live runner (port-free)", () => {
  it("covers 100% of TRACK3_BATCH_ROWS (64/64) across 6 decoded batches", () => {
    expect(TRACK3_LIVE_BATCHES).toHaveLength(6);
    const partitionRows = Object.values(TRACK3_BATCH_ROWS).flat();
    const liveRows = TRACK3_LIVE_BATCHES.flatMap((b) => b.ledgerRows);
    expect(new Set(liveRows).size).toBe(64);
    expect(liveRows).toEqual(partitionRows);

    const scenarios = buildAllTrack3LiveScenarios();
    expect(scenarios.size).toBe(6);
    expect(buildTrack3LiveSignInScenario().steps.length).toBe(5);
    for (const batch of TRACK3_LIVE_BATCHES) {
      expect(scenarios.get(batch.id)?.steps.length).toBeGreaterThanOrEqual(7);
    }

    const report = buildTrack3LiveReport(
      TRACK3_LIVE_BATCHES.map((b) => ({
        number: b.number,
        id: b.id,
        title: b.title,
        status: "passed",
        screenshot: `${b.id}.png`,
        ledgerRows: b.ledgerRows,
      })),
      0,
    );
    expect(report.mode).toBe("rewrite-only");
    expect(report.batchesPassed).toBe(6);
    expect(report.coveredRowCount).toBe(64);
    expect(report.pendingCandidateRows).toHaveLength(64);
  });

  it("verifies every Track 3 live UI selector exists verbatim in source files", () => {
    for (const batch of TRACK3_LIVE_BATCHES) {
      const joined = batch.sourceFiles.map(readSource).join("\n");
      for (const selector of batch.selectors) {
        expect(
          joined.includes(selector),
          `${batch.id} missing selector "${selector}"`,
        ).toBe(true);
      }
    }
  });

  it("drives all 6 live batches in mock window including L3-ESC-05 and SSE writes", async () => {
    const state = {
      signedIn: false,
      signingInStep: "form" as "form" | "choose",
      appearance: "light" as "light" | "dark",
      compact: false,
      signinError: "",
      passphraseInput: "",
      quickAddOpen: false,
      quickAddDraft: "",
      quickAddTitleCreated: false,
      addEditCreated: false,
      blockedFiltered: false,
      searchQuery: "",
      searchFocused: false,
      editorOpen: "none" as "none" | "anchor" | "target" | "addEdit",
      editorTitle: TRACK3_LIVE_FIXTURE.tasks.editorTarget as string,
      editorEstimate: "",
      editorVersion: 1,
      editorSaved: false,
      conflictVisible: false,
      filterModalOpen: false,
      batchDepsOpen: false,
      depChecked: false,
      graphOpen: false,
      externalSseCreated: false,
      postReconnectCreated: false,
    };
    const captured: string[] = [];
    const extWrites: Track3ExternalWriteAction[] = [];

    const window: ElectronWindow = {
      async elements() {
        return buildMockElements(state);
      },
      async fill(node, text) {
        const el = buildMockElements(state).find((e) => e.node === node);
        if (!el) return;
        if (el.name === "Passphrase") state.passphraseInput = text;
        if (el.name === "Title" && state.quickAddOpen)
          state.quickAddDraft = text;
        if (el.name === "Title" && state.editorOpen !== "none")
          state.editorTitle = text;
        if (el.name === "Estimate (minutes)") state.editorEstimate = text;
        if (el.name === "Search tasks") state.searchQuery = text;
      },
      async click(node) {
        const el = buildMockElements(state).find((e) => e.node === node);
        if (!el) return;
        if (el.name === "Sign in") {
          if (state.passphraseInput === TRACK3_LIVE_FIXTURE.passphrase) {
            state.signinError = "";
            state.signingInStep = "choose";
          } else {
            state.signinError = "Invalid passphrase";
          }
        }
        if (el.name === TRACK3_LIVE_FIXTURE.defaultProfileName)
          state.signedIn = true;
        if (el.name === "Dark appearance") state.appearance = "dark";
        if (el.name === "Light appearance") state.appearance = "light";
        if (el.name === "Compact mode") state.compact = true;
        if (el.name === "Expand window") state.compact = false;
        if (el.name === "Sign out") {
          state.signedIn = false;
          state.signingInStep = "form";
        }
        if (el.name === "Quick add") state.quickAddOpen = !state.quickAddOpen;
        if (el.name === "Add task") {
          state.quickAddOpen = false;
          state.quickAddTitleCreated = true;
          state.quickAddDraft = "";
        }
        if (el.name === "Add and edit") {
          state.quickAddOpen = false;
          state.addEditCreated = true;
          state.editorOpen = "addEdit";
        }
        if (el.name === `Open ${TRACK3_LIVE_FIXTURE.tasks.anchor}`)
          state.editorOpen = "anchor";
        if (el.name === `Open ${TRACK3_LIVE_FIXTURE.tasks.editorTarget}`)
          state.editorOpen = "target";
        if (el.name === "Back to tasks" || el.name === "Discard changes") {
          if (el.name === "Discard changes" && state.conflictVisible) {
            state.editorSaved = true;
            state.conflictVisible = false;
          }
          state.editorOpen = "none";
        }
        if (el.name === "Apply filters") {
          state.blockedFiltered = true;
          state.filterModalOpen = false;
        }
        if (el.name === "Clear filters") state.blockedFiltered = false;
        if (el.name === "Filters") state.filterModalOpen = true;
        if (el.name === "Cancel") state.filterModalOpen = false;
        if (el.name === "Batch…") state.batchDepsOpen = true;
        if (el.name === "Close Batch dependencies") state.batchDepsOpen = false;
        if (el.name === "Clear search") state.searchQuery = "";
        if (el.name === "Save changes") {
          if (state.conflictVisible) return;
          state.editorVersion += 1;
        }
        if (el.name === TRACK3_LIVE_FIXTURE.tasks.companion)
          state.depChecked = true;
        if (el.name === "View Dependencies") state.graphOpen = true;
        if (el.name === "Close Dependencies") state.graphOpen = false;
      },
    };

    const driver = createTrack3LiveDriver({
      waitMs: 50,
      onCaptureBatch: (id) => {
        captured.push(id);
      },
      onExternalWrite: async (action) => {
        extWrites.push(action);
        if (action === "bump-editor-target") state.conflictVisible = true;
        if (action === "create-sse-task") state.externalSseCreated = true;
        if (action === "create-post-reconnect-task")
          state.postReconnectCreated = true;
      },
      evaluateDom: async (expr) => {
        if (expr === signinErrorProbeExpression) return state.signinError;
        if (expr === preloadBoundaryProbeExpression) {
          return {
            hasTodo: true,
            hasEndpoint: true,
            hasHttp: true,
            hasCopy: true,
            noNodeRequire: true,
            noNodeProcess: true,
          };
        }
        if (expr === appearanceProbeExpression) return state.appearance;
        if (expr === layoutModeProbeExpression)
          return state.compact ? "compact" : "full";
        if (expr === dispatchEscapeExpression) return true;
        if (expr === groupCountsProbeExpression) {
          return [
            { name: "P1", countText: "2 tasks", rowCount: 2 },
            { name: "P2", countText: "2 tasks", rowCount: 2 },
          ];
        }
        if (expr === domTextProbeExpression(".filter-note"))
          return "Planning views show open Tasks only.";
        if (expr === domTextProbeExpression(".dependency-summary"))
          return TRACK3_LIVE_FIXTURE.tasks.blocker;
        if (expr === focusShortcutProbeExpression("k")) {
          state.searchFocused = true;
          return "Search tasks";
        }
        if (
          expr === `document.activeElement?.getAttribute("aria-label") ?? null`
        )
          return state.searchFocused ? "Search tasks" : null;
        if (expr === editorValuesProbeExpression) {
          return {
            title: state.editorTitle,
            estimate: state.editorEstimate,
            versionText: `Version ${state.editorVersion}`,
          };
        }
        if (
          expr ===
          dependencySettledProbeExpression(TRACK3_LIVE_FIXTURE.tasks.companion)
        ) {
          return { ok: state.depChecked };
        }
        if (expr === graphViewProbeExpression) {
          return {
            open: state.graphOpen,
            rootTitle: TRACK3_LIVE_FIXTURE.tasks.anchor,
            hasSvg: true,
          };
        }
        return null;
      },
    });

    for (const [id, scenario] of buildAllTrack3LiveScenarios()) {
      const result = await runScenario(scenario, {
        withSession: (u) => u({ window }),
        drivers: { electron: driver },
      });
      expect(result.kind, id).toBe("passed");
    }
    expect(captured).toEqual(TRACK3_LIVE_BATCHES.map((b) => b.id));
    expect(extWrites).toEqual([
      "bump-editor-target",
      "create-sse-task",
      "create-post-reconnect-task",
    ]);
  });

  it("refuses forbidden port 14310, protected paths, and validates CLI flags", () => {
    expect(FORBIDDEN_M69_PORTS.has(14310)).toBe(true);
    expect(() =>
      validateM69Config({
        serverBin: "/bin/server",
        electronBin: "/bin/electron",
        distDir: "/tmp/dist",
        scratchHome: "/tmp/t3-live",
        port: 14310,
      }),
    ).toThrow(/forbidden/i);
    expect(() =>
      validateM69Config({
        serverBin: "/bin/server",
        electronBin: "/bin/electron",
        distDir: "/tmp/dist",
        scratchHome: "/tmp/.todo/bad",
        port: 0,
      }),
    ).toThrow(/protected Todo folder/i);
    expect(
      parseTrack3LiveCliArgs([
        "/bin/cli",
        "/bin/srv",
        "/bin/el",
        "/tmp/dist",
        "--out",
        "/tmp/out",
        "--batch",
        "m71-t3-signin-and-window,m71-t3-live-sse-sync",
      ]).batchIds,
    ).toEqual(["m71-t3-signin-and-window", "m71-t3-live-sse-sync"]);
    expect(() =>
      parseTrack3LiveCliArgs([
        "/bin/cli",
        "/bin/srv",
        "/bin/el",
        "/tmp/dist",
        "--out",
        "/tmp/out",
        "--batch",
        "unknown-batch",
      ]),
    ).toThrow(/Unknown --batch/);
  });

  it("rejects failed preload boundary and layout probe mismatches", async () => {
    const driver = createTrack3LiveDriver({
      waitMs: 30,
      evaluateDom: async (expr) =>
        expr === preloadBoundaryProbeExpression ? { hasTodo: false } : "full",
      onExternalWrite: async () => {},
    });
    const dummyWindow: ElectronWindow = {
      elements: async () => [],
      click: async () => {},
      fill: async () => {},
    };
    const ac = new AbortController();
    await expect(
      driver({
        session: { window: dummyWindow },
        input: { kind: "assert-preload-boundary" },
        signal: ac.signal,
      }),
    ).rejects.toThrow(/Preload check failed/);
    await expect(
      driver({
        session: { window: dummyWindow },
        input: { kind: "assert-layout-mode", expected: "compact" },
        signal: ac.signal,
      }),
    ).rejects.toThrow(/assert-layout-mode.*"full"/);
  });
});

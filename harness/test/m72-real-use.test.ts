import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import {
  blockedCompleteSegments,
  reopenCancelledSegments,
  searchSegments,
} from "../scripts/electron/candidate/m78-journeys.ts";
import { validateM69Config } from "../scripts/electron/m6-9/driver.ts";
import {
  appearanceProbeExpression,
  createM72ScenarioDriver,
  customSeriesProbeExpression,
  footerTotalProbeExpression,
  groupCountsProbeExpression,
  planningEyebrowProbeExpression,
} from "../scripts/electron/m7-2/probes.ts";
import {
  buildAllM72Scenarios,
  buildSignInScenario,
  M72_CHECKBOXES,
} from "../scripts/electron/m7-2/scenarios.ts";
import {
  M72_FIXTURE_SPEC,
  parseBootstrapSeriesRrules,
} from "../scripts/electron/m7-2/seed.ts";
import type {
  AccessibleElement,
  ElectronWindow,
} from "../src/electron/driver.ts";
import { runScenario } from "../src/scenario-runner.ts";

const repoRoot = new URL("../../", import.meta.url);
const readSource = (relativePath: string) =>
  readFileSync(new URL(relativePath, repoRoot), "utf8");

function buildMockM72Elements(state: {
  moreFilters: boolean;
  quickAddOpen: boolean;
  filterActive: boolean;
  batchPreviewed: boolean;
  imported: boolean;
}): AccessibleElement[] {
  const t = M72_FIXTURE_SPEC.tasks;
  const elements: AccessibleElement[] = [
    { role: "heading", name: "Sign in to Todo", value: null },
    { role: "textbox", name: "Passphrase", value: "" },
    { role: "button", name: "Sign in", value: null },
    { role: "button", name: M72_FIXTURE_SPEC.defaultProfileName, value: null },
    { role: "heading", name: "All tasks", value: null },
    {
      role: "button",
      name: state.filterActive ? "Filters, 1 active" : "Filters",
      value: null,
    },
    { role: "dialog", name: "Filter tasks", value: null },
    { role: "button", name: "Show all filters", value: null },
    { role: "combobox", name: "Type a filter", value: "" },
    { role: "button", name: `${M72_FIXTURE_SPEC.projectName} 2`, value: null },
    {
      role: "button",
      name: state.moreFilters ? "More filters 1 active" : "More filters",
      value: null,
    },
    { role: "button", name: `#${M72_FIXTURE_SPEC.tagName}`, value: null },
    { role: "button", name: "P1 Do first", value: null },
    { role: "button", name: "Apply filters", value: null },
    { role: "button", name: "Clear filters", value: null },
    { role: "button", name: "More actions", value: null },
    { role: "menuitem", name: "Edit Tasks…", value: null },
    { role: "heading", name: "Edit Tasks", value: null },
    { role: "checkbox", name: `${t.projectOther} P3`, value: null },
    {
      role: "checkbox",
      name: state.batchPreviewed
        ? `${t.otherProject} P2 ${M72_FIXTURE_SPEC.otherProjectName} E1 v1 Ready (v1)`
        : `${t.otherProject} P2`,
      value: null,
    },
    { role: "radio", name: "P4", value: null },
    { role: "button", name: "Preview", value: null },
    { role: "button", name: "Apply", value: null },
    { role: "button", name: "Done", value: null },
    { role: "menuitem", name: "Import…", value: null },
    { role: "dialog", name: "Import Tasks", value: null },
    { role: "button", name: "Paste or edit JSON", value: null },
    { role: "textbox", name: "Import JSON items", value: "" },
    { role: "heading", name: "Preview import", value: null },
    { role: "button", name: "Import", value: null },
    { role: "heading", name: "Import results", value: null },
    { role: "button", name: "Settings", value: null },
    { role: "heading", name: "Appearance", value: null },
    { role: "radio", name: "Dark appearance", value: null },
    { role: "radio", name: "Light appearance", value: null },
    { role: "button", name: "All tasks 7", value: null },
    { role: "button", name: "Quick add", value: null },
    { role: "textbox", name: "Title", value: "" },
    { role: "button", name: "Add task", value: null },
    { role: "navigation", name: "Projects", value: null },
    {
      role: "heading",
      name: M72_FIXTURE_SPEC.projectName,
      value: null,
    },
    { role: "region", name: "Edit task", value: null },
    { role: "button", name: "Recurrence", value: null },
    { role: "button", name: "Tue", value: null },
    { role: "button", name: "Back to tasks", value: null },
    { role: "button", name: `Open ${t.projectTagP1}`, value: null },
    { role: "button", name: `Open ${t.createSeries}`, value: null },
    { role: "button", name: `Open ${t.editableSeries}`, value: null },
    { role: "button", name: `Open ${t.skipSeries}`, value: null },
    { role: "button", name: `Open ${t.customSeries}`, value: null },
    {
      role: "button",
      name: `Open ${M72_FIXTURE_SPEC.importedTask.title}`,
      value: null,
    },
    {
      role: "button",
      name: `Open ${M72_FIXTURE_SPEC.quickAddTitle}`,
      value: null,
    },
  ];
  if (!state.filterActive) {
    elements.push(
      { role: "button", name: `Open ${t.projectOther}`, value: null },
      { role: "button", name: `Open ${t.otherProject}`, value: null },
    );
  }
  if (state.quickAddOpen) {
    elements.push({ role: "region", name: "Quick add", value: null });
  }
  return elements.map((entry, idx) => ({ ...entry, node: idx + 1 }));
}

describe("M7-2 16-checkbox real-use suite & Candidate 15 parity prep", () => {
  it("defines all 16 M7-2 checkboxes in order and decodes every scenario", () => {
    expect(M72_CHECKBOXES).toHaveLength(16);
    expect(M72_CHECKBOXES.map((c) => c.number)).toEqual(
      Array.from({ length: 16 }, (_, i) => i + 1),
    );
    expect(new Set(M72_CHECKBOXES.map((c) => c.id)).size).toBe(16);
    expect(buildSignInScenario().steps.length).toBe(5);
    const scenarios = buildAllM72Scenarios();
    expect(scenarios.size).toBe(16);
    for (const check of M72_CHECKBOXES) {
      expect(scenarios.get(check.id)?.steps.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("verifies every M7-2 UI selector string exists verbatim in renderer and client-core sources", () => {
    for (const check of M72_CHECKBOXES) {
      const joined = check.sourceFiles.map(readSource).join("\n");
      for (const selector of check.selectors) {
        expect(
          joined.includes(selector),
          `${check.id} selector "${selector}" missing from ${check.sourceFiles.join(", ")}`,
        ).toBe(true);
      }
    }
  });

  it("drives all 16 checkboxes cleanly through the M7-2 scenario driver and captures PNG hooks", async () => {
    const state = {
      appearance: "light" as "light" | "dark",
      quickAddOpen: false,
      filterActive: false,
      batchPreviewed: false,
      narrowFooter: false,
      moreFilters: false,
      seriesDialog: "none" as "none" | "create" | "edit",
      imported: false,
    };
    const captures: string[] = [];

    const window: ElectronWindow = {
      async elements() {
        const list = buildMockM72Elements(state);
        if (state.seriesDialog === "create") {
          list.push(
            { role: "dialog", name: "Create Series", value: null, node: 901 },
            { role: "button", name: "Create Series", value: null, node: 902 },
          );
        } else if (state.seriesDialog === "edit") {
          list.push(
            {
              role: "dialog",
              name: "Series recurrence",
              value: null,
              node: 903,
            },
            { role: "button", name: "Save Series", value: null, node: 904 },
            { role: "button", name: "Skip Occurrence", value: null, node: 905 },
          );
        }
        return list;
      },
      async readText(node) {
        return String(node).length > 0 ? "" : "";
      },
      async fill() {},
      async click(node) {
        const el = (await this.elements(new AbortController().signal)).find(
          (e) => e.node === node,
        );
        if (!el) return;
        if (
          el.name === "Apply filters" ||
          el.name.startsWith(M72_FIXTURE_SPEC.projectName)
        ) {
          state.filterActive = true;
          if (state.moreFilters) state.narrowFooter = true;
        }
        if (el.name === "Clear filters" || el.name.startsWith("All tasks")) {
          state.filterActive = false;
          state.narrowFooter = false;
          state.moreFilters = false;
        }
        if (el.name.startsWith("More filters")) state.moreFilters = true;
        if (el.name === "Preview") state.batchPreviewed = true;
        if (el.name === "Done") state.batchPreviewed = false;
        if (el.name === "Dark appearance") state.appearance = "dark";
        if (el.name === "Light appearance") state.appearance = "light";
        if (el.name === "Quick add") state.quickAddOpen = true;
        if (el.name === "Add task") state.quickAddOpen = false;
        if (el.name === "Recurrence") {
          state.seriesDialog = captures.length === 12 ? "create" : "edit";
        }
        if (
          el.name === "Create Series" ||
          el.name === "Save Series" ||
          el.name === "Skip Occurrence"
        ) {
          state.seriesDialog = "none";
        }
      },
    };

    const driver = createM72ScenarioDriver({
      waitMs: 50,
      onCaptureCheck: (checkId) => {
        captures.push(checkId);
      },
      evaluateDom: async (expr) => {
        if (expr === appearanceProbeExpression) return state.appearance;
        if (expr === planningEyebrowProbeExpression)
          return "Tuesday, November 24";
        if (expr === groupCountsProbeExpression) {
          return [
            { name: "P1", countText: "1 task", rowCount: 1 },
            { name: "P2", countText: "2 tasks", rowCount: 2 },
          ];
        }
        if (expr === footerTotalProbeExpression) {
          return state.narrowFooter
            ? { text: "1 task", rowCount: 1 }
            : { text: "9 tasks", rowCount: 9 };
        }
        if (expr === customSeriesProbeExpression) {
          return {
            open: true,
            ruleLabel: "RFC 5545 · Read only",
            ruleCode: M72_FIXTURE_SPEC.customRrule,
            ruleNotes:
              "This custom rule is preserved. Preset editing is unavailable.",
            allPresetsDisabled: true,
            startDisabled: true,
            saveDisabled: true,
            skipEnabled: true,
          };
        }
        return null;
      },
    });

    const signIn = await runScenario(buildSignInScenario(), {
      withSession: (use) => use({ window }),
      drivers: { electron: driver },
    });
    expect(signIn.kind).toBe("passed");

    const all = buildAllM72Scenarios();
    for (const check of M72_CHECKBOXES) {
      const scenario = all.get(check.id);
      expect(scenario).toBeDefined();
      if (!scenario) continue;
      const result = await runScenario(scenario, {
        withSession: (use) => use({ window }),
        drivers: { electron: driver },
      });
      expect(result.kind, check.id).toBe("passed");
    }
    expect(captures).toEqual(M72_CHECKBOXES.map((c) => c.id));
  });

  it("refuses forbidden ports, protected home dirs, ambiguous prefixes, and mismatched DOM probes", async () => {
    expect(() =>
      validateM69Config({
        serverBin: "/bin/server",
        electronBin: "/bin/electron",
        distDir: "/tmp/dist",
        scratchHome: "/tmp/scratch",
        port: 14310,
      }),
    ).toThrow(/forbidden/i);

    expect(() =>
      validateM69Config({
        serverBin: "/bin/server",
        electronBin: "/bin/electron",
        distDir: "/tmp/dist",
        scratchHome: "/tmp/.todo/home",
        port: 0,
      }),
    ).toThrow(/protected Todo folder/i);

    const badDriver = createM72ScenarioDriver({
      waitMs: 10,
      evaluateDom: async (expr) => {
        if (expr === customSeriesProbeExpression) {
          return {
            open: true,
            ruleLabel: "RFC 5545",
            ruleCode: M72_FIXTURE_SPEC.customRrule,
            ruleNotes: "",
            allPresetsDisabled: false,
            startDisabled: false,
            saveDisabled: false,
            skipEnabled: true,
          };
        }
        if (expr === footerTotalProbeExpression) {
          return { text: "3 tasks", rowCount: 2 };
        }
        return "invalid";
      },
    });
    const ambiguousWindow: ElectronWindow = {
      elements: async () => [
        { role: "button", name: "Alpha Launch 2", node: 1 },
        { role: "button", name: "Alpha Launch filter", node: 2 },
      ],
      click: async () => {},
      fill: async () => {},
    };
    const ambiguousResult = await runScenario(
      {
        id: "ambig",
        boundary: "test",
        normalize: [],
        steps: [
          {
            id: "s1",
            surface: "electron",
            input: {
              kind: "click-prefix",
              role: "button",
              prefix: "Alpha Launch",
            },
            expect: [{ path: "/kind", value: "click-prefix" }],
          },
        ],
      },
      {
        withSession: (use) => use({ window: ambiguousWindow }),
        drivers: { electron: badDriver },
      },
    );
    expect(ambiguousResult).toMatchObject({
      kind: "failed",
      failure: { kind: "driver", message: expect.stringMatching(/Ambiguous/) },
    });

    const badCustom = await runScenario(
      {
        id: "bad-custom",
        boundary: "test",
        normalize: [],
        steps: [
          {
            id: "s2",
            surface: "electron",
            input: {
              kind: "assert-custom-series",
              expectedRule: M72_FIXTURE_SPEC.customRrule,
            },
            expect: [],
          },
        ],
      },
      {
        withSession: (use) => use({ window: ambiguousWindow }),
        drivers: { electron: badDriver },
      },
    );
    expect(badCustom.kind).toBe("failed");
  });

  it("keeps M72 fixture invariants valid and verifies M7-8 candidate 15 parity fixes", () => {
    const titles = Object.values(M72_FIXTURE_SPEC.tasks);
    expect(new Set(titles).size).toBe(titles.length);
    expect(M72_FIXTURE_SPEC.customRrule).toContain("COUNT=4");
    expect(JSON.stringify([M72_FIXTURE_SPEC.importedTask])).toContain(
      "M72 Imported Task",
    );

    const cSearch = searchSegments("candidate", {});
    expect(
      (
        cSearch[0] as {
          steps: readonly { id: string; input: { text?: string } }[];
        }
      ).steps.find((s) => s.id === "enter-query")?.input.text,
    ).toBe("fixture-no-match-74");

    const cBlocked = blockedCompleteSegments("candidate");
    expect(
      (
        cBlocked.find((s) => "alertCheck" in s) as {
          alertCheck: { contains: string };
        }
      ).alertCheck.contains,
    ).toBe("Finish or cancel these Dependencies");

    const cReopen = reopenCancelledSegments("candidate", {});
    const firstReopen = cReopen[0];
    expect(firstReopen && "steps" in firstReopen).toBe(true);
    const observeOpen =
      firstReopen && "steps" in firstReopen
        ? firstReopen.steps.find((s) => s.id === "observe-open")
        : undefined;
    expect(observeOpen?.input).toEqual({
      kind: "absent",
      role: "menuitem",
      name: "Reopen task",
    });

    const parsedSeries = parseBootstrapSeriesRrules(
      [
        "event: bootstrap",
        "id: cur_1",
        `data: ${JSON.stringify({ kind: "bootstrap", series: [{ id: "ser_1", recurrence: { rrule: M72_FIXTURE_SPEC.editableUpdatedRrule } }] })}`,
        "",
        "event: patch",
      ].join("\n"),
    );
    expect(parsedSeries.get("ser_1")).toBe(
      M72_FIXTURE_SPEC.editableUpdatedRrule,
    );
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildWave1SeedPlan } from "../scripts/electron/m5-9/fixture.ts";
import settings from "../scripts/electron/m5-9/fixtures.json";
import {
  activeViewExpression,
  dependencyChoiceSelector,
  dependencyDialogExpression,
  filterDialogExpression,
  graphNodeSelector,
  graphStageExpression,
  quickAddExpression,
  seriesDialogExpression,
  spotlightExpression,
  wave1Interactions,
  wave1Selectors,
} from "../scripts/electron/m5-9/selectors.ts";
import {
  formatWave1MarkdownTable,
  nearestRank,
  summarizeWave1Samples,
} from "../scripts/electron/m5-9/summary.ts";

type Attrs = Record<string, string>;

interface NodeSpec {
  tag: string;
  attrs?: Attrs;
  classes?: readonly string[];
  text?: string;
  value?: string;
  checked?: boolean;
  children?: readonly MockElement[];
}

class MockElement {
  readonly tag: string;
  readonly attrs: Attrs;
  readonly classes: readonly string[];
  readonly text: string;
  readonly value: string | undefined;
  readonly checked: boolean | undefined;
  readonly children: readonly MockElement[];

  constructor({
    tag,
    attrs = {},
    classes = [],
    text = "",
    value,
    checked,
    children = [],
  }: NodeSpec) {
    this.tag = tag.toLowerCase();
    this.attrs = attrs;
    this.classes = classes;
    this.text = text;
    this.value = value;
    this.checked = checked;
    this.children = children;
  }

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join("");
  }

  getAttribute(name: string): string | null {
    return Object.hasOwn(this.attrs, name) ? (this.attrs[name] ?? "") : null;
  }

  hasAttribute(name: string): boolean {
    return Object.hasOwn(this.attrs, name);
  }

  private matchesSimple(token: string): boolean {
    let rest = token;
    const tagMatch = /^[a-z][\w-]*/iu.exec(rest);
    if (tagMatch) {
      if (this.tag !== tagMatch[0].toLowerCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    const idRe = /#([A-Za-z0-9_-]+)/gu;
    let idMatch = idRe.exec(rest);
    while (idMatch !== null) {
      if (this.getAttribute("id") !== idMatch[1]) return false;
      idMatch = idRe.exec(rest);
    }
    rest = rest.replace(/#([A-Za-z0-9_-]+)/gu, "");

    const attrRe = /\[([^\]]+)\]/gu;
    let attrMatch = attrRe.exec(rest);
    while (attrMatch !== null) {
      const inner = attrMatch[1] ?? "";
      const eq = inner.indexOf("=");
      if (eq < 0) {
        if (!this.hasAttribute(inner)) return false;
      } else {
        const key = inner.slice(0, eq);
        const val = inner.slice(eq + 1).replace(/^"|"$/gu, "");
        if (this.getAttribute(key) !== val) return false;
      }
      attrMatch = attrRe.exec(rest);
    }
    rest = rest.replace(/\[([^\]]+)\]/gu, "");

    for (const part of rest.split(".").filter(Boolean)) {
      if (!this.classes.includes(part)) return false;
    }
    return true;
  }

  querySelectorAll(selector: string): MockElement[] {
    const parts: string[] = [];
    let current = "";
    let depth = 0;
    for (const ch of selector.trim()) {
      if (ch === "[") depth += 1;
      else if (ch === "]" && depth > 0) depth -= 1;
      if (/\s/u.test(ch) && depth === 0) {
        if (current) {
          parts.push(current);
          current = "";
        }
      } else {
        current += ch;
      }
    }
    if (current) parts.push(current);
    let candidates: MockElement[] = [this];
    for (const part of parts) {
      const next: MockElement[] = [];
      const visit = (node: MockElement) => {
        for (const child of node.children) {
          if (child.matchesSimple(part)) next.push(child);
          visit(child);
        }
      };
      for (const root of candidates) visit(root);
      candidates = Array.from(new Set(next));
    }
    return candidates;
  }

  querySelector(selector: string): MockElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

const el = (
  tag: string,
  options: Omit<NodeSpec, "tag" | "children"> = {},
  children: readonly MockElement[] = [],
) => new MockElement({ tag, ...options, children });

function evaluateExpression(
  expression: string,
  document: MockElement,
): unknown {
  return new Function("document", `return ${expression}`)(document);
}

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const readRepoFile = (relativePath: string) =>
  readFileSync(join(repoRoot, relativePath), "utf8");

describe("m5-9 interaction census and selector expressions", () => {
  it("claims every wave1 interaction category for electron.renderer in census.tsv", () => {
    const tsv = readRepoFile(
      "harness/fixtures/interaction-producers/census.tsv",
    );
    const claimed = new Set(
      tsv
        .split("\n")
        .slice(1)
        .filter(Boolean)
        .map((line) => line.split("\t"))
        .filter(
          (cols) => cols[2] === "claimed" && cols[3] === "electron.renderer",
        )
        .map((cols) => `${cols[0]}:${cols[1]}`),
    );
    for (const entry of Object.values(wave1Interactions)) {
      expect(claimed.has(`${entry.inventory_id}:${entry.subtype}`)).toBe(true);
    }
  });

  it("evaluates activeViewExpression and spotlightExpression accurately", () => {
    const doc = el("body", {}, [
      el("h1", { attrs: { id: "view-title" }, text: "All tasks" }),
      el("nav", { attrs: { "aria-label": "Planning views" } }, [
        el("button", {
          attrs: { "aria-current": "page" },
          text: "All tasks 40",
        }),
      ]),
      el("nav", { attrs: { "aria-label": "Projects" } }, [
        el("button", { text: "Project 1 10" }),
      ]),
      el("div", { classes: ["task-search"] }, [
        el("input", { attrs: { "aria-label": "Search tasks" }, value: "Wave" }),
        el("button", { classes: ["task-search-clear"], text: "×" }),
      ]),
      el("section", { attrs: { "aria-label": "Top results" } }, [
        el(
          "button",
          { classes: ["spotlight-card"], attrs: { "data-reason": "due" } },
          [
            el("span", {
              classes: ["spotlight-title"],
              text: "Wave Due Anchor",
            }),
          ],
        ),
        el(
          "button",
          { classes: ["spotlight-card"], attrs: { "data-reason": "energy" } },
          [
            el("span", {
              classes: ["spotlight-title"],
              text: "Wave Energy Anchor",
            }),
          ],
        ),
        el(
          "button",
          { classes: ["spotlight-card"], attrs: { "data-reason": "unblocks" } },
          [
            el("span", {
              classes: ["spotlight-title"],
              text: "Wave Blocker Anchor",
            }),
          ],
        ),
      ]),
    ]);
    expect(evaluateExpression(activeViewExpression, doc)).toEqual({
      heading: "All tasks",
      planningNav: "All tasks 40",
      projectsNav: null,
    });
    expect(evaluateExpression(spotlightExpression, doc)).toEqual({
      open: true,
      queryText: "Wave",
      clearVisible: true,
      cards: [
        { reason: "due", title: "Wave Due Anchor" },
        { reason: "energy", title: "Wave Energy Anchor" },
        { reason: "unblocks", title: "Wave Blocker Anchor" },
      ],
    });
  });

  it("evaluates quick-add, filter, series, dependency picker, and graph expressions", () => {
    const candidateId = "00000000-0000-4000-8000-000000000099";
    const neighborId = "00000000-0000-4000-8000-000000000088";
    const doc = el("body", {}, [
      el("section", { attrs: { "aria-label": "Quick add" } }, [
        el("form", { attrs: { "aria-busy": "false" } }, [
          el("input", {
            attrs: { id: "quick-title" },
            value: "Quick #Tag1 p1",
          }),
          el("div", { classes: ["parsed-draft"] }),
          el("button", { attrs: { type: "submit" }, text: "Add task" }),
        ]),
      ]),
      el("button", {
        classes: ["task-filter-trigger"],
        attrs: { "aria-label": "Filters, 1 active" },
      }),
      el("button", { classes: ["task-clear-filters"], text: "Clear filters" }),
      el("div", { classes: ["task-filter-dialog"] }, [
        el("button", { classes: ["filter-more-trigger"] }),
        el("button", { attrs: { "data-tag": "true" }, text: "#Tag 1" }),
        el("ul", { classes: ["filter-active-list"] }, [
          el("li", { text: "#Tag 1" }),
        ]),
      ]),
      el("div", { classes: ["series-recurrence-summary"] }, [
        el("span", { text: "Weekdays" }),
      ]),
      el("div", { classes: ["series-dialog"] }, [
        el("div", { classes: ["rule-preview"] }, [
          el("code", { text: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" }),
        ]),
      ]),
      el("div", { attrs: { "data-testid": "dependency-picker" } }, [
        el("input", {
          attrs: { "aria-label": "Search Tasks in this Profile" },
          value: "Wave Dep Candidate",
        }),
        el("ul", { classes: ["dependency-choices"] }, [
          el("li", {}, [
            el("button", {
              attrs: {
                "data-testid": `dependency-choice-${candidateId}`,
                "aria-checked": "true",
              },
            }),
          ]),
        ]),
      ]),
      el("section", { attrs: { "data-testid": "dependency-graph" } }, [
        el("button", {
          attrs: {
            "data-graph-node": "",
            "data-task-id": neighborId,
            "data-selected": "true",
          },
        }),
        el("button", {
          attrs: { "data-graph-node": "", "data-task-id": "other" },
        }),
        el("button", {
          attrs: {
            "data-testid": "dependency-graph-overview",
            "data-active": "true",
          },
          text: "Show nearby Tasks",
        }),
      ]),
    ]);

    expect(evaluateExpression(quickAddExpression, doc)).toEqual({
      open: true,
      title: "Quick #Tag1 p1",
      busy: "false",
      parsed: true,
      submitDisabled: false,
    });
    expect(evaluateExpression(filterDialogExpression, doc)).toEqual({
      open: true,
      showingAll: true,
      moreExpanded: true,
      activeCount: 1,
      error: null,
      clearVisible: true,
      triggerLabel: "Filters, 1 active",
    });
    expect(evaluateExpression(seriesDialogExpression, doc)).toEqual({
      open: true,
      rule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
      busy: false,
      editorSummary: "Weekdays",
    });
    expect(
      evaluateExpression(dependencyDialogExpression(candidateId), doc),
    ).toEqual({
      open: true,
      query: "Wave Dep Candidate",
      choiceCount: 1,
      candidatePresent: true,
      candidateChecked: true,
      pendingCount: 0,
    });
    expect(evaluateExpression(graphStageExpression, doc)).toEqual({
      open: true,
      nodeCount: 2,
      selectedId: neighborId,
      overviewVisible: true,
      overviewActive: true,
      overviewLabel: "Show nearby Tasks",
    });
    expect(dependencyChoiceSelector(candidateId)).toBe(
      `[data-testid="dependency-choice-${candidateId}"]`,
    );
    expect(graphNodeSelector(neighborId)).toBe(
      `[data-testid="dependency-graph"] [data-graph-node][data-task-id="${neighborId}"]`,
    );
    expect(wave1Selectors.filterDialog).toBe(".task-filter-dialog");

    const empty = el("body");
    expect(evaluateExpression(spotlightExpression, empty)).toMatchObject({
      open: false,
    });
    expect(evaluateExpression(quickAddExpression, empty)).toMatchObject({
      open: false,
    });
    expect(evaluateExpression(filterDialogExpression, empty)).toMatchObject({
      open: false,
      clearVisible: false,
    });
    expect(evaluateExpression(seriesDialogExpression, empty)).toMatchObject({
      open: false,
    });
    expect(
      evaluateExpression(dependencyDialogExpression(candidateId), empty),
    ).toMatchObject({ open: false });
    expect(evaluateExpression(graphStageExpression, empty)).toMatchObject({
      open: false,
    });
  });
});

describe("m5-9 seed plans and budget aggregation", () => {
  it("builds deterministic ordinary and large plans matching fixtures.json", () => {
    for (const fixtureName of ["ordinary", "large"] as const) {
      const plan = buildWave1SeedPlan(fixtureName, "2026-11-24");
      expect(plan.tasks).toHaveLength(settings[fixtureName].tasks);
      expect(plan.anchorKeys.graphKeys).toHaveLength(
        settings[fixtureName].graphChainLength,
      );
      const titles = plan.tasks.map((task) => task.title);
      expect(new Set(titles).size).toBe(plan.tasks.length);
      expect(
        plan.edges.filter((edge) => edge.blockerKey === "spotlight-blocker"),
      ).toHaveLength(2);
      expect(plan.edges).toContainEqual({
        dependentKey: "dep-root",
        blockerKey: "dep-initial",
      });
      const candidate = plan.tasks.find((task) => task.key === "dep-candidate");
      expect(candidate?.title).toBe("Wave Dep Candidate");
    }
  });

  it("excludes warmup samples and enforces median/p99/completion budgets", () => {
    expect(nearestRank([], 0.5)).toBeNull();
    expect(nearestRank([2, 4, 6, 8, 10], 0.5)).toBe(6);
    expect(nearestRank([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.99)).toBe(10);

    const summary = summarizeWave1Samples(
      "ordinary",
      [
        {
          journey: "view-switch",
          inventory_id: "I04",
          subtype: "viewSwitch",
          batch: 0,
          iteration: 0,
          warmup: true,
          outcome: "completed",
          duration_ms: 999,
          driverMs: 999,
        },
        {
          journey: "view-switch",
          inventory_id: "I04",
          subtype: "viewSwitch",
          batch: 1,
          iteration: 0,
          warmup: false,
          outcome: "completed",
          duration_ms: 20,
          driverMs: 22,
        },
        {
          journey: "filter-modal",
          inventory_id: "I05",
          subtype: "applyFilters",
          batch: 1,
          iteration: 0,
          warmup: false,
          outcome: "completed",
          duration_ms: 300,
          driverMs: 305,
        },
        {
          journey: "series-dialog",
          inventory_id: "I17",
          subtype: "saveSeries",
          batch: 1,
          iteration: 0,
          warmup: false,
          outcome: "failed",
          duration_ms: 15,
          driverMs: 16,
        },
      ],
      { median_ms: 20, p99_ms: 300 },
    );

    expect(summary.totalMeasured).toBe(3);
    expect(summary.allPass).toBe(false);
    expect(summary.categories[0]).toMatchObject({
      journey: "view-switch",
      median_ms: 20,
      p99_ms: 20,
      pass: true,
    });
    expect(summary.categories[1]).toMatchObject({
      journey: "filter-modal",
      pass: false,
    });
    expect(summary.categories[2]).toMatchObject({
      journey: "series-dialog",
      nonCompleted: 1,
      pass: false,
    });

    const exactPass = summarizeWave1Samples("ordinary", [
      {
        journey: "filter-modal",
        inventory_id: "I05",
        subtype: "applyFilters",
        batch: 1,
        iteration: 0,
        warmup: false,
        outcome: "completed",
        duration_ms: 20,
        driverMs: 21,
      },
      {
        journey: "filter-modal",
        inventory_id: "I05",
        subtype: "applyFilters",
        batch: 1,
        iteration: 1,
        warmup: false,
        outcome: "completed",
        duration_ms: 300,
        driverMs: 301,
      },
    ]);
    expect(exactPass.allPass).toBe(true);
    expect(exactPass.categories[0]).toMatchObject({
      median_ms: 20,
      p99_ms: 300,
      pass: true,
    });

    const markdown = formatWave1MarkdownTable(summary);
    expect(markdown).toContain("| view-switch | I04 | viewSwitch |");
    expect(markdown).toContain("| PASS |");
    expect(markdown).toContain("| FAIL |");
  });

  it("enforces ADR-0010 boundary, line cap, and zero machine path hygiene in m5-9", () => {
    const dir = join(repoRoot, "harness/scripts/electron/m5-9");
    const files = readdirSync(dir);
    for (const file of files) {
      const content = readFileSync(join(dir, file), "utf8");
      expect(content).not.toMatch(/\/Users\/|\/home\//u);
      if (file.endsWith(".ts")) {
        expect(content.split("\n").length).toBeLessThan(600);
        expect(content).not.toMatch(/from\s+["'][^"']*(?:apps|packages)\//u);
      }
    }
  });
});

import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";

const readSrc = (rel: string) =>
  readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8");

it("positions the Wide sidebar toggle inside the top-left .shell-pane gutter without pushing the eyebrow", () => {
  const shellCss = readSrc("shell/shell.css").replace(/\/\*[\s\S]*?\*\//g, "");
  expect(shellCss).toMatch(
    /\.shell-pane\s*\{[^}]*position:\s*relative;[^}]*padding:\s*44px/,
  );
  const toggleRule = shellCss.match(/\.shell-sidebar-toggle\s*\{([^}]*)\}/);
  expect(toggleRule?.[1]).toContain("position: absolute;");
  expect(toggleRule?.[1]).toContain("inset-block-start: 10px;");
  expect(toggleRule?.[1]).toContain("inset-inline-start: 12px;");
  expect(toggleRule?.[1]).not.toContain("margin-block-end");
});

it("fills the Wide search field with --surface-sunk without a visible resting outline", () => {
  const css = readSrc("search/task-search.css").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
  const rule = css.match(
    /\.task-search-field \[data-slot="token-input-editor"\]\s*\{([^}]*)\}/,
  );
  expect(rule?.[1]).toContain("border: 1px solid transparent;");
  expect(rule?.[1]).toContain("border-radius: var(--radius-lg);");
  expect(rule?.[1]).toContain("background: var(--surface-sunk);");
  expect(rule?.[1]).not.toContain("border: 1px solid var(--input)");
  expect(rule?.[1]).not.toContain("background: var(--background)");
});

it("adds non-shrinking styling for closed row .task-status without :has()", () => {
  const listCss = readSrc("tasks/task-list.css");
  expect(listCss).not.toContain(":has(");
  expect(listCss).toMatch(/\.task-status\s*\{\s*flex:\s*none;\s*\}/);
});

it("places TaskConflict first in .task-editor-lead and uses container-scoped revealConflictNote in both conflict banners", () => {
  const editorTsx = readSrc("tasks/task-editor.tsx");
  const leadIndex = editorTsx.indexOf('<div className="task-editor-lead">');
  const conflictUseIndex = editorTsx.indexOf("{conflictPanel}", leadIndex);
  const contextIndex = editorTsx.indexOf("<EditorContext", leadIndex);
  expect(leadIndex).toBeGreaterThan(0);
  expect(conflictUseIndex).toBeGreaterThan(leadIndex);
  expect(conflictUseIndex).toBeLessThan(contextIndex);
  expect(editorTsx).not.toContain("{compact && conflictPanel}");
  expect(editorTsx).not.toContain("{!compact && conflictPanel}");

  const taskConflictTsx = readSrc("tasks/task-conflict.tsx");
  const seriesConflictTsx = readSrc("tasks/series-conflict.tsx");
  expect(taskConflictTsx).toContain("revealConflictNote(section.current)");
  expect(taskConflictTsx).not.toContain("scrollIntoView");
  expect(seriesConflictTsx).toContain("revealConflictNote(block.current)");
  expect(seriesConflictTsx).not.toContain("scrollIntoView");

  const editorCss = readSrc("tasks/task-editor.css");
  expect(editorCss).toMatch(
    /\.task-conflict\s*\{[^}]*margin-block-end:\s*var\(--group\);[^}]*scroll-margin-block-start:\s*calc\(var\(--group\) \+ var\(--near\)\);/,
  );

  const seriesCss = readSrc("tasks/series-dialog.css");
  expect(seriesCss).toMatch(
    /\.series-scroll\s*\{[^}]*scroll-padding-block-start:\s*var\(--near\);/,
  );
  expect(seriesCss).toMatch(
    /\.series-conflict-block\s*\{[^}]*scroll-margin-block-start:\s*var\(--near\);/,
  );
});

it("wires Order Select with items={orderItems}, SelectLabel, and SelectValue", () => {
  const searchTsx = readSrc("search/task-search.tsx");
  expect(searchTsx).toContain(
    "const orderItems = planningOrders.map(([value, label]) => ({ value, label }));",
  );
  expect(searchTsx).toMatch(/<Select\s+items=\{orderItems\}/);
  expect(searchTsx).toContain(
    '<SelectLabel className="sr-only">Task order</SelectLabel>',
  );
  expect(searchTsx).toContain('<SelectValue placeholder="Order" />');
});

it("styles dark-mode outline Button slots cleanly inside @layer components without touching solid, destructive, or unlayered controls", () => {
  const indexCss = readSrc("index.css")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ");
  const layerMatch = indexCss.match(/@layer components\s*\{(.*)\}\s*body\s*\{/);
  expect(layerMatch).not.toBeNull();
  const block = layerMatch?.[1] ?? "";
  const rules = [...block.matchAll(/([^{}]+)\{([^{}]+)\}/g)].map((m) => ({
    selector: (m[1] ?? "").trim(),
    body: (m[2] ?? "").trim(),
  }));
  expect(rules.length).toBe(2);
  for (const rule of rules) {
    expect(rule.selector).toContain(':root[data-appearance="dark"]');
    expect(rule.selector).toContain('[data-slot="button"]');
    expect(rule.selector).toContain('[data-slot="dialog-close"]');
    expect(rule.selector).toContain(
      ':not([data-variant="solid"], [data-variant="destructive"])',
    );
  }
  expect(rules[0]?.body).toContain("border-color: var(--input);");
  expect(rules[0]?.body).toContain("background: var(--card);");
  expect(rules[1]?.selector).toMatch(/:hover:not\(\s*\[data-disabled\]\s*\)/);
  expect(rules[1]?.body).toContain("background: var(--muted);");
});

it("keeps touched production modules within line budgets and free of machine paths or forbidden renderer imports", () => {
  for (const rel of [
    "shell/shell.tsx",
    "search/task-search.tsx",
    "tasks/task-row.tsx",
    "tasks/conflict-scroll.ts",
    "tasks/task-conflict.tsx",
    "tasks/series-conflict.tsx",
    "tasks/workspace.tsx",
  ]) {
    const source = readSrc(rel);
    const lines = source.split("\n").length - (source.endsWith("\n") ? 1 : 0);
    expect(lines, rel).toBeLessThan(600);
    expect(source, rel).not.toMatch(/\/Users\/|\/home\//);
    expect(source, rel).not.toMatch(
      /from\s+["'](?:node:|effect|@todo\/domain)/,
    );
  }
  const editor = readSrc("tasks/task-editor.tsx");
  const editorLines =
    editor.split("\n").length - (editor.endsWith("\n") ? 1 : 0);
  expect(editorLines).toBeLessThanOrEqual(881);
});

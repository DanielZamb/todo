import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "@effect/vitest";

const rootDir = resolve(import.meta.dirname, "..");

const readSource = (relativePath: string): string =>
  readFileSync(resolve(rootDir, relativePath), "utf8");

const GROUP_4B_CSS_FILES = [
  "src/shell/profiles-projects.css",
  "src/shell/navigation.css",
  "src/shell/token-settings.css",
  "src/tasks/batch-edit-panel.css",
] as const;

const GROUP_4B_PROD_TS_FILES = [
  "src/session/connection.ts",
  "src/session/session-profiles.ts",
  "src/shell/profiles-projects-state.ts",
  "src/shell/profiles-projects-cards.tsx",
  "src/shell/profiles-projects.tsx",
  "src/shell/navigation.tsx",
  "src/shell/profile-lifecycle-dialogs.tsx",
  "src/shell/shell.tsx",
  "src/shell/token-state.ts",
  "src/shell/token-dialogs.tsx",
  "src/shell/token-settings.tsx",
  "src/tasks/batch-edit-format.ts",
  "src/tasks/batch-edit-touches.tsx",
  "src/tasks/batch-edit-selection.tsx",
  "src/tasks/batch-edit-state.ts",
  "src/tasks/batch-edit-fields.tsx",
  "src/tasks/batch-edit-dialog.tsx",
  "src/tasks/workspace-dialogs.tsx",
  "src/tasks/workspace.tsx",
] as const;

it("forbids --warning, --tint-warning, and --popover tokens across Group 4B stylesheets", () => {
  for (const path of GROUP_4B_CSS_FILES) {
    const css = readSource(path);
    expect(css, path).not.toMatch(/--(?:tint-)?warning|--popover/u);
  }
});

it("preserves navigation.css position static and aligns compact menu counts, dark mauve surface, and compact height", () => {
  const css = readSource("src/shell/navigation.css");
  expect(css).toContain("  position: static;");

  const baseIndicatorIndex = css.indexOf(
    '.shell-menu [data-slot="menu-item-indicator"]',
  );
  const alignedIndicatorSelector =
    '.shell-menu .shell-compact-option-count + [data-slot="menu-item-indicator"]';
  const alignedIndicatorIndex = css.lastIndexOf(alignedIndicatorSelector);
  expect(baseIndicatorIndex).toBeGreaterThan(-1);
  expect(alignedIndicatorIndex).toBeGreaterThan(baseIndicatorIndex);
  const alignedRuleBlock = css.slice(alignedIndicatorIndex);
  expect(alignedRuleBlock).toContain("margin-inline-start: 0");

  expect(css).toContain(':root[data-appearance="dark"] .shell-menu[data-slot]');
  expect(css).toContain("background: var(--card)");
  expect(css).toContain("min-height: 26px");
});

it("defines inline batch panel sizing and sticky floating selection bar in batch-edit-panel.css", () => {
  const css = readSource("src/tasks/batch-edit-panel.css");
  expect(css).toContain(".shell-detail:has(> .batch-panel)");
  expect(css).toContain("460px");
  expect(css).toContain("560px");
  expect(css).toContain(".batch-select-bar");
  expect(css).toContain("position: sticky");
});

it("keeps every Group 4B production TS/TSX file under 600 lines and free of path leaks or hand-rolled ARIA roles", () => {
  for (const path of GROUP_4B_PROD_TS_FILES) {
    const source = readSource(path);
    const lineCount = source.match(/\n/gu)?.length ?? 0;
    expect(lineCount, `${path} lines=${lineCount}`).toBeLessThan(600);
    expect(source, path).not.toMatch(/\/(?:Users|home)\//u);
    expect(source, path).not.toMatch(
      /\brole\s*=\s*["'](?:dialog|tablist|tab|tabpanel|switch|menu|listbox|toolbar|tree)["']/u,
    );
  }
});

it("preserves required Group 4B behavioral and test anchors", () => {
  expect(readSource("src/shell/navigation.tsx")).toContain(
    'count === 1 ? "task" : "tasks"',
  );
  expect(readSource("src/tasks/batch-edit-dialog.tsx")).toContain(
    "onClick={(event) => submit(false, event.nativeEvent)}",
  );
  const tokenDialogs = readSource("src/shell/token-dialogs.tsx");
  expect(tokenDialogs).toContain("onSubmit();");
  expect(tokenDialogs).toContain("onClick={onConfirm}");
});

it("prevents radio crush in batch-edit-panel.css for every Radio class used in batch edit", () => {
  const panelCss = readSource("src/tasks/batch-edit-panel.css");
  const radioSources = [
    readSource("src/tasks/batch-edit-dialog.tsx"),
    readSource("src/tasks/batch-edit-fields.tsx"),
  ].join("\n");

  const radioClasses = new Set<string>();
  for (const match of radioSources.matchAll(
    /<Radio\b[^>]*\bclassName="([^"]+)"/gu,
  )) {
    for (const token of (match[1] ?? "").split(/\s+/u)) {
      if (token.startsWith("batch-")) radioClasses.add(token);
    }
  }
  expect(radioClasses.size).toBeGreaterThanOrEqual(4);
  for (const className of radioClasses) {
    expect(panelCss).toContain(`.${className}[data-slot="radio"]`);
  }

  const blanketIndex = panelCss.indexOf('.batch-panel [data-slot="radio"]');
  expect(blanketIndex).toBeGreaterThan(-1);
  const blanketBlock = panelCss.slice(blanketIndex, blanketIndex + 400);
  expect(blanketBlock).toContain("width: auto;");
  expect(blanketBlock).toContain("height: auto;");
  expect(blanketBlock).toContain("min-width: 0;");
  expect(blanketBlock).toContain("border-radius: var(--radius);");

  const choicesIndex = panelCss.indexOf(
    '.batch-choices[data-slot="radio-group"]',
  );
  expect(choicesIndex).toBeGreaterThan(-1);
  expect(panelCss.slice(choicesIndex, choicesIndex + 220)).toContain(
    "flex-direction: row;",
  );

  const compactStripIndex = panelCss.indexOf(
    '.batch-compact-strip[data-slot="radio-group"]',
  );
  expect(compactStripIndex).toBeGreaterThan(-1);
  expect(panelCss.slice(compactStripIndex, compactStripIndex + 220)).toContain(
    "flex-direction: row;",
  );
});

it("keeps token dialogs pinned on compact viewports, uses solid destructive CTA, sunken wells, and ui-sdk Select", () => {
  const css = readSource("src/shell/token-settings.css");
  const dialogs = readSource("src/shell/token-dialogs.tsx");

  const dialogIndex = css.indexOf(".token-dialog {");
  expect(dialogIndex).toBeGreaterThan(-1);
  const dialogBlock = css.slice(dialogIndex, dialogIndex + 360);
  expect(dialogBlock).toContain("display: flex;");
  expect(dialogBlock).toContain("flex-direction: column;");
  expect(dialogBlock).toContain("max-block-size: calc(100dvh - 24px);");
  expect(dialogBlock).toContain("overflow: hidden;");

  const bodyIndex = css.indexOf(".token-form-body {");
  expect(bodyIndex).toBeGreaterThan(-1);
  const bodyBlock = css.slice(bodyIndex, bodyIndex + 260);
  expect(bodyBlock).toContain("flex: 1 1 auto;");
  expect(bodyBlock).toContain("min-block-size: 0;");
  expect(bodyBlock).toContain("overflow-y: auto;");

  const footerIndex = css.indexOf(".token-dialog-footer {");
  expect(footerIndex).toBeGreaterThan(-1);
  expect(css.slice(footerIndex, footerIndex + 260)).toContain(
    "flex-shrink: 0;",
  );

  const destructiveIndex = css.indexOf(
    ".token-dialog-footer [data-destructive]",
  );
  expect(destructiveIndex).toBeGreaterThan(-1);
  const destructiveBlock = css.slice(destructiveIndex, destructiveIndex + 260);
  expect(destructiveBlock).toContain("background: var(--destructive);");
  expect(destructiveBlock).toContain("border-color: var(--destructive);");
  expect(destructiveBlock).toContain("--destructive-foreground");

  const rowIndex = css.indexOf(".token-row {");
  expect(rowIndex).toBeGreaterThan(-1);
  const rowBlock = css.slice(rowIndex, rowIndex + 260);
  expect(rowBlock).toContain("border: 0;");
  expect(rowBlock).toContain("background: var(--surface-sunk);");

  expect(dialogs).not.toMatch(/<select\b/u);
});

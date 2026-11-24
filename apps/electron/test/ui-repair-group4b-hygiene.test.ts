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

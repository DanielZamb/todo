import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";

const readSrc = (rel: string) =>
  readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8");

const group2CssFiles = [
  "tasks/quick-add.css",
  "search/task-filters.css",
  "search/task-filters-compact.css",
  "search/task-search.css",
];

const group2ProdFiles = [
  "search/filter-date-picker.tsx",
  "search/task-filter-model.ts",
  "search/task-filter-suggestions.ts",
  "search/task-filter-lines.tsx",
  "search/task-filters.tsx",
  "search/task-search.tsx",
  "tasks/quick-add-spans.ts",
  "tasks/quick-add-state.ts",
  "tasks/quick-add-depends.tsx",
  "tasks/quick-add-line.tsx",
  "tasks/quick-add-interactions.ts",
  "tasks/add-task.tsx",
  "tasks/commands.ts",
  "tasks/workspace-dialogs.tsx",
  "tasks/workspace.tsx",
  "shell/icons.tsx",
];

it("keeps Group 2 CSS free of warning/popover tokens and preserves required layout rules", () => {
  for (const rel of group2CssFiles) {
    const css = readSrc(rel);
    expect(css, rel).not.toMatch(/--(?:tint-)?warning|--popover/u);
  }
  expect(readSrc("tasks/quick-add.css")).toContain("word-spacing:");
  expect(readSrc("search/task-filters-compact.css")).toContain(
    "height: 100dvh;",
  );
  expect(readSrc("search/task-filters.css")).toContain("flex: none;");
});

it("keeps Group 2 Filter date inputs free of native <input type='date'>", () => {
  expect(readSrc("search/task-filter-lines.tsx")).not.toContain('type="date"');
  expect(readSrc("search/filter-date-picker.tsx")).not.toContain('type="date"');
});

it("keeps Group 2 production files under 600 lines, free of machine paths, and free of hand-rolled ARIA roles", () => {
  for (const rel of group2ProdFiles) {
    const text = readSrc(rel);
    expect(text, `${rel} ARIA roles`).not.toMatch(
      /role="(?:dialog|tablist|tab|tabpanel|switch|menu|listbox|toolbar|tree)"/u,
    );
    expect(text, `${rel} machine paths`).not.toMatch(/\/Users\/|\/home\//u);
    expect(text.split("\n").length - 1, `${rel} < 600 lines`).toBeLessThan(600);
  }
});

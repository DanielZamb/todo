import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";

const readSrc = (rel: string) =>
  readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8");

const addedCssFiles = ["shell/empty-state.css", "search/task-spotlight.css"];

const zeroWarningEverywhereCss = [
  "shell/empty-state.css",
  "search/task-spotlight.css",
  "search/task-search.css",
  "session/access.css",
  "shell/shell.css",
];

const group3ProdFiles = [
  "shell/art.tsx",
  "shell/empty-state.tsx",
  "shell/appearance-init.ts",
  "shell/shell.tsx",
  "search/task-spotlight-model.ts",
  "search/task-spotlight.tsx",
  "search/task-search.tsx",
  "tasks/task-row.tsx",
  "tasks/task-row-actions.tsx",
  "tasks/task-list.tsx",
  "tasks/workspace.tsx",
  "session/access.tsx",
  "main.tsx",
  "App.tsx",
];

it("keeps Group 3 CSS free of warning/popover tokens and preserves Compact and identity fixes", () => {
  for (const rel of zeroWarningEverywhereCss) {
    const css = readSrc(rel);
    expect(css, rel).not.toMatch(/--(?:tint-)?warning|--popover/u);
  }
  expect(addedCssFiles.length).toBeGreaterThan(0);

  const listCss = readSrc("tasks/task-list.css");
  const compactHideMatch = listCss.match(
    /\[data-layout="compact"\]\s+\.task-row-meta\s+:is\(([^)]+)\)/u,
  );
  expect(compactHideMatch?.[1] ?? "").not.toContain(".task-relation");
  expect(listCss).toMatch(
    /\[data-layout="compact"\]\s+\.task-row-meta\s+\.task-relation\s*\{[^}]*order:\s*-1;/u,
  );
  expect(listCss).toMatch(
    /\[data-layout="compact"\]\s+\.task-row\[data-status="done"\]\s+\.task-status\s*\{\s*display:\s*none;/u,
  );
  expect(listCss).toMatch(
    /\.task-row-identity\s+code\s*\{[^}]*background:\s*var\(--card\);/u,
  );

  const shellCss = readSrc("shell/shell.css");
  expect(shellCss).toContain("overflow-x: hidden;");
  expect(shellCss).toContain("overflow-wrap: anywhere;");

  const indexCss = readSrc("index.css");
  expect(indexCss).toContain("@media (prefers-color-scheme: dark)");
  expect(indexCss).toContain("@media (prefers-reduced-motion: reduce)");
  expect(readSrc("shell/empty-state.css")).toContain(
    "@media (prefers-reduced-motion: reduce)",
  );
});

it("keeps Group 3 production files under 600 lines and free of forbidden patterns", () => {
  for (const rel of group3ProdFiles) {
    const text = readSrc(rel);
    expect(text, `${rel} ARIA roles`).not.toMatch(
      /role="(?:dialog|tablist|tab|tabpanel|switch|menu|listbox|toolbar|tree)"/u,
    );
    expect(text, `${rel} machine paths`).not.toMatch(/\/Users\/|\/home\//u);
    expect(text, `${rel} native date/time inputs`).not.toMatch(
      /type="(?:date|time)"/u,
    );
    expect(text.split("\n").length - 1, `${rel} < 600 lines`).toBeLessThan(600);
  }
});

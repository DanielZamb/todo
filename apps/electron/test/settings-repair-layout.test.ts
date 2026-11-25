import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "@effect/vitest";

const root = resolve(import.meta.dirname, "../../..");

const read = (relPath: string) => readFileSync(join(root, relPath), "utf8");

const settingsCssFiles = [
  "apps/electron/src/settings/server-settings.css",
  "apps/electron/src/settings/reachability-settings.css",
  "apps/electron/src/shell/appearance.css",
  "apps/electron/src/shell/session-status.css",
  "apps/electron/src/shell/notification-settings.css",
  "apps/electron/src/shell/snapshot-settings.css",
] as const;

const allTouchedCssFiles = [
  ...settingsCssFiles,
  "apps/electron/src/tasks/dependency-dialog.css",
  "apps/electron/src/tasks/lifecycle-dialogs.css",
  "apps/electron/src/tasks/task-editor-compact.css",
] as const;

const touchedProdTsFiles = [
  "apps/electron/desktop/managed-server.ts",
  "apps/electron/src/settings/server-settings-state.ts",
  "apps/electron/src/settings/managed-server-section.tsx",
  "apps/electron/src/settings/server-settings.tsx",
  "apps/electron/src/settings/reachability-settings.tsx",
  "apps/electron/src/shell/workspace-settings.tsx",
  "apps/electron/src/shell/session-status.tsx",
  "apps/electron/src/shell/notification-types.ts",
  "apps/electron/src/shell/notification-state.ts",
  "apps/electron/src/shell/use-notifications.ts",
  "apps/electron/src/shell/notification-settings.tsx",
  "apps/electron/src/shell/discovery-dialog.tsx",
  "apps/electron/src/shell/snapshot-state.ts",
  "apps/electron/src/shell/snapshot-dialogs.tsx",
  "apps/electron/src/shell/snapshot-settings.tsx",
  "apps/electron/src/tasks/task-editor-fields.ts",
  "apps/electron/src/tasks/transfer-dialog.tsx",
] as const;

it("keeps all Group 5 CSS custom properties defined in index.css with zero warning/popover tokens", () => {
  const indexCss = read("apps/electron/src/index.css");
  const definedTokens = new Set(
    [...indexCss.matchAll(/--([a-z0-9-]+)\s*:/giu)].map((m) => `--${m[1]}`),
  );

  for (const rel of allTouchedCssFiles) {
    const css = read(rel);
    const usedTokens = new Set(
      [...css.matchAll(/var\(\s*(--[a-z0-9-]+)/giu)].flatMap((m) => {
        const token = m[1];
        return token !== undefined && token !== "--anchor-width" ? [token] : [];
      }),
    );
    const missing = [...usedTokens].filter(
      (token) => !definedTokens.has(token),
    );
    expect(missing, `${rel} undefined tokens`).toEqual([]);
    const addedCss =
      rel === "apps/electron/src/tasks/dependency-dialog.css"
        ? css.slice(css.indexOf(".dependency-dialog footer"))
        : css;
    expect(addedCss, `${rel} forbidden tokens`).not.toMatch(
      /--warning|--tint-warning|--popover/u,
    );
  }
});

it("contains Compact Settings overflow, fixes Notifications Switch row & thumb, adds P2-10 footer hairline, and protects Compact Attachments", () => {
  for (const rel of settingsCssFiles) {
    const css = read(rel);
    expect(css, `${rel} min-width: 0`).toContain("min-width: 0;");
    expect(css, `${rel} overflow-wrap`).toContain("overflow-wrap: anywhere;");
  }

  const notifCss = read("apps/electron/src/shell/notification-settings.css");
  expect(notifCss).toMatch(
    /\.notification-toggle-card\[data-slot="field"\]\s*\{[^}]*flex-direction:\s*row;/u,
  );
  expect(notifCss).toMatch(
    /\.notification-toggle-card\s+\[data-slot="switch-thumb"\]\[data-checked\][\s\S]*?margin-inline-start:\s*0;/u,
  );

  const depCss = read("apps/electron/src/tasks/dependency-dialog.css");
  expect(depCss).toMatch(
    /\.dependency-dialog footer\s*\{[^}]*border-block-start:\s*1px solid var\(--border\);/u,
  );
  expect(depCss).toMatch(
    /@media \(max-width:\s*500px\)[\s\S]*\.dependency-dialog footer\s*\{\s*padding-block:\s*8px 0;/u,
  );

  const compactCss = read("apps/electron/src/tasks/task-editor-compact.css");
  expect(compactCss).toMatch(
    /\.task-editor\[data-view="field"\]\s+\.task-details\s+>\s*section:not\(:has\(\[data-active\]\)\)/u,
  );
  expect(compactCss).not.toMatch(
    /\.task-details\s+section:not\(:has\(\[data-active\]\)\)/u,
  );
  expect(compactCss).toMatch(
    /\.task-editor\[data-view="field"\]\s+\.task-details\s+>\s*section:not\(\[data-group="When"\]\)\s*>\s*dl\s*>\s*div/u,
  );

  const lifecycleCss = read("apps/electron/src/tasks/lifecycle-dialogs.css");
  expect(lifecycleCss).toMatch(
    /\.lifecycle-dialog\s*\{[^}]*overflow:\s*hidden;/u,
  );
  expect(lifecycleCss).toMatch(
    /\.lifecycle-body\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-block-size:\s*0;[^}]*overflow-y:\s*auto;/u,
  );
  expect(lifecycleCss).toMatch(
    /\.lifecycle-footer\s*\{[^}]*flex-shrink:\s*0;/u,
  );
});

it("keeps every touched production file under 600 lines with zero machine paths or hand-rolled ARIA widget roles", () => {
  const machinePathPattern = new RegExp(`/${"Users"}/|/${"home"}/`, "u");
  for (const rel of touchedProdTsFiles) {
    const text = read(rel);
    const lineCount = text.split("\n").length - 1;
    expect(lineCount, `${rel} lines`).toBeLessThan(600);
    expect(text, `${rel} machine paths`).not.toMatch(machinePathPattern);
    expect(text, `${rel} ARIA roles`).not.toMatch(
      /role="(?:dialog|tablist|tab|tabpanel|switch|menu|listbox|toolbar|tree)"/u,
    );
  }
});

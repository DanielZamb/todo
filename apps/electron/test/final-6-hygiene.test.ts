import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "@effect/vitest";

const root = resolve(import.meta.dirname, "../../..");

const touchedCssFiles = [
  "apps/electron/src/tasks/attachments.css",
  "apps/electron/src/shell/snapshot-settings.css",
];

const addedFiles = [
  "apps/electron/desktop/desktop-shell-paths.ts",
  "apps/electron/desktop/bridge.ts",
  "apps/electron/desktop/ipc.ts",
  "apps/electron/desktop/preload.ts",
  "apps/electron/desktop/main.ts",
  "apps/electron/src/App.tsx",
  "apps/electron/src/shell/profile-lifecycle-interactions.ts",
  "apps/electron/src/shell/profile-lifecycle-dialogs.tsx",
  "apps/electron/src/shell/use-discovery-show.ts",
  "apps/electron/src/shell/snapshot-interactions.ts",
  "apps/electron/src/shell/snapshot-dialogs.tsx",
  "apps/electron/src/shell/snapshot-settings.tsx",
  "apps/electron/src/shell/snapshot-state.ts",
  "apps/electron/src/shell/use-snapshot-reveal.ts",
  "apps/electron/src/shell/workspace-settings.tsx",
  "apps/electron/src/tasks/attachment-interactions.ts",
  "apps/electron/src/tasks/attachment-row.tsx",
  "apps/electron/src/tasks/attachments-panel.tsx",
  "apps/electron/src/tasks/use-attachment-desktop.ts",
  "apps/electron/src/tasks/dependency-dialog.tsx",
  "apps/electron/src/tasks/dependency-drag-interactions.ts",
  "apps/electron/src/tasks/dependency-drag.ts",
  "apps/electron/src/tasks/use-dependency-drag.ts",
  "apps/electron/src/tasks/row-props.ts",
  "apps/electron/src/tasks/task-row.tsx",
  "apps/electron/src/tasks/task-row-actions.tsx",
  "apps/electron/src/tasks/task-list.tsx",
];

function lines(relPath: string): number {
  return readFileSync(join(root, relPath), "utf8").split("\n").length - 1;
}

it("keeps zero --warning/--tint-warning/--popover tokens in added styles, zero hand-rolled ARIA roles, and zero absolute machine paths", () => {
  for (const rel of touchedCssFiles) {
    const css = readFileSync(join(root, rel), "utf8");
    expect(css, rel).not.toMatch(/--warning|--tint-warning|--popover/u);
  }

  const taskListCss = readFileSync(
    join(root, "apps/electron/src/tasks/task-list.css"),
    "utf8",
  );
  const dragCssStart = taskListCss.indexOf(".task-row[data-dragging]");
  expect(dragCssStart).toBeGreaterThan(-1);
  expect(taskListCss.slice(dragCssStart)).not.toMatch(
    /--warning|--tint-warning|--popover/u,
  );

  for (const rel of addedFiles) {
    const text = readFileSync(join(root, rel), "utf8");
    expect(text, `${rel} ARIA roles`).not.toMatch(
      /role="(?:dialog|tablist|tab|tabpanel|switch|menu|listbox|toolbar|tree)"/u,
    );
    expect(text, `${rel} machine paths`).not.toMatch(/\/Users\/|\/home\//u);
  }
});

it("satisfies every production file line budget", () => {
  expect(lines("apps/electron/src/tasks/workspace.tsx")).toBeLessThanOrEqual(
    595,
  );
  expect(lines("apps/electron/src/tasks/task-editor.tsx")).toBeLessThanOrEqual(
    862,
  );
  expect(lines("apps/electron/src/shell/snapshot-settings.tsx")).toBeLessThan(
    600,
  );
  expect(lines("apps/electron/src/tasks/attachments-panel.tsx")).toBeLessThan(
    600,
  );

  for (const rel of addedFiles) {
    if (rel === "apps/electron/src/tasks/task-editor.tsx") continue;
    expect(lines(rel), `${rel} < 600 lines`).toBeLessThan(600);
  }
});

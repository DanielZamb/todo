import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";

const readTask = (rel: string) =>
  readFileSync(new URL(`../src/tasks/${rel}`, import.meta.url), "utf8");

it("keeps Group 6 CSS free of --popover tokens and Group 6 code free of machine paths, ARIA roles, native selects, and >=600 lines", () => {
  for (const rel of ["batch-depend.css", "batch-dialogs.css"]) {
    expect(readTask(rel), rel).not.toMatch(/--popover/u);
  }
  const prodFiles = [
    "batch-depend-dialog.tsx",
    "batch-depend-picker.tsx",
    "batch-depend-state.ts",
    "import-tasks-dialog.tsx",
    "import-tasks-insight.tsx",
    "import-tasks-report.tsx",
    "import-tasks-schema.ts",
    "import-tasks-state.ts",
  ];
  for (const rel of prodFiles) {
    const text = readTask(rel);
    expect(text, `${rel} machine paths`).not.toMatch(/\/Users\/|\/home\//u);
    expect(text, `${rel} ARIA roles`).not.toMatch(
      /role="(?:dialog|tablist|tab|tabpanel|switch|menu|listbox|toolbar|tree)"/u,
    );
    expect(text.split("\n").length - 1, `${rel} < 600`).toBeLessThan(600);
  }
  for (const rel of ["batch-depend-dialog.tsx", "batch-depend-picker.tsx"]) {
    expect(readTask(rel), `${rel} native select`).not.toMatch(/<select/u);
  }
});

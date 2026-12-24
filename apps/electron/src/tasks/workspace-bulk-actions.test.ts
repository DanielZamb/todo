import { expect, it } from "@effect/vitest";
import { buildWorkspaceBulkActions } from "./workspace-bulk-actions.ts";

it("opens each dialog of the More actions menu from its own action", () => {
  const opened: string[] = [];
  const actions = buildWorkspaceBulkActions({
    disabled: false,
    recordReceipt: () => {},
    onOpenBatch: () => opened.push("batch"),
    onOpenImport: () => opened.push("import"),
    onOpenDependencies: () => opened.push("dependencies"),
  });
  expect(actions.map(({ name }) => name)).toEqual([
    "Edit Tasks…",
    "Import…",
    "Profile Dependencies…",
  ]);
  for (const action of actions) action.select?.(new Event("click"));
  expect(opened).toEqual(["batch", "import", "dependencies"]);
});

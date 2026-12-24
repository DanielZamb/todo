import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { rowMetrics } from "../src/tasks/row-window.ts";

it("computes with the sizes the style sheets draw", () => {
  const read = (path: string) =>
    readFileSync(new URL(path, import.meta.url), "utf8");
  expect(read("../src/index.css")).toContain(
    `--row-height: ${rowMetrics.row}px;`,
  );
  expect(read("../src/index.css")).toContain(`--apart: ${rowMetrics.apart}px;`);
  expect(read("../src/tasks/task-list.css")).toMatch(
    new RegExp(`\\.task-group ul \\{[^}]*gap: ${rowMetrics.gap}px;`, "u"),
  );
});

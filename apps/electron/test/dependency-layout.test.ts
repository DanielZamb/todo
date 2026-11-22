import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";

// The Dependencies rows' reveal rule, read from the stylesheet (the renderer has no layout engine under test; the native
// frames are the proof in a real window, as in conflict-layout.test.ts).
const css = readFileSync(
  new URL("../src/tasks/dependency-summary.css", import.meta.url),
  "utf8",
);
const list = readFileSync(
  new URL("../src/tasks/task-list.css", import.meta.url),
  "utf8",
);

// The id and Copy appear on hover and on keyboard focus, never all the time (RW-4, option A, L3 12:25).
it("shows a neighbour row's actions only on hover and focus, and hides the chevron under them", () => {
  expect(css).toContain(
    ".dependency-row:is(:hover, :focus-within) .task-row-actions {\n  opacity: 1;\n}",
  );
  expect(css).toContain(
    ".dependency-row:is(:hover, :focus-within) .dependency-chevron {\n  opacity: 0;\n}",
  );
  expect(css).not.toMatch(/(^|\n)\.dependency-row\s+\.task-row-actions\s*\{/);
  expect(css).not.toMatch(/(^|\n)\.task-row-actions\s*\{/);
});

it("starts from the main list's rule: the actions are hidden until a row is hovered or focused", () => {
  expect(list).toMatch(
    /\.task-row-actions \{[^}]*position: absolute;[^}]*opacity: 0;[^}]*\}/,
  );
});

it("draws a blocked neighbour with a dashed outline and a closed one struck through", () => {
  expect(css).toMatch(
    /\.dependency-row\[data-state="blocked"\] \.dependency-link \{\s*outline: 1\.5px dashed/,
  );
  expect(css).toMatch(
    /\.dependency-row:is\(\[data-state="done"\], \[data-state="cancelled"\]\)\s*\.dependency-title \{[^}]*line-through/,
  );
});

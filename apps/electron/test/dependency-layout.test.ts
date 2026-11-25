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

it("contains .task-row layout/style, applies content-visibility: auto with intrinsic height, restores visibility on active/feedback rows, elevates active rows above following rows, removes :has(), and keeps W2 census lines in task-row.tsx", () => {
  expect(list).not.toContain(":has(");
  expect(list).toContain("contain: layout style;");
  expect(list).toMatch(
    /\.task-row\s*\{[^}]*contain:\s*layout style;[^}]*content-visibility:\s*auto;[^}]*contain-intrinsic-block-size:\s*var\(--row-height\);/u,
  );
  expect(list).toMatch(
    /\.task-row:is\(:hover, :focus-within, \[data-menu-open\], \[data-copy-visible\]\)\s*\{\s*z-index: 2;\s*content-visibility:\s*visible;/,
  );
  expect(list).toMatch(
    /\.task-row\[data-write-feedback\]\s*\{\s*content-visibility:\s*visible;/,
  );
  const rowSource = readFileSync(
    new URL("../src/tasks/task-row.tsx", import.meta.url),
    "utf8",
  );
  expect(rowSource).toContain('const action = closed ? "reopen" : "complete";');
  expect(rowSource).toContain('{ inventory_id: "I12", subtype: action }');
});

it("draws a blocked neighbour with a dashed outline and a closed one struck through", () => {
  expect(css).toMatch(
    /\.dependency-row\[data-state="blocked"\] \.dependency-link \{\s*outline: 1\.5px dashed/,
  );
  expect(css).toMatch(
    /\.dependency-row:is\(\[data-state="done"\], \[data-state="cancelled"\]\)\s*\.dependency-title \{[^}]*line-through/,
  );
});

const tabs = readFileSync(
  new URL("../src/tasks/task-detail-tabs.css", import.meta.url),
  "utf8",
);
const view = readFileSync(
  new URL("../src/tasks/history-view.css", import.meta.url),
  "utf8",
);

// Fix round 1, L1: the disabled graph arrow is bare and muted like History's; the editor's disabled fill is for hover and focus.
it("draws the disabled Dependency graph arrow without a fill unless it is hovered or focused", () => {
  expect(tabs).toMatch(
    /\.task-detail-tab-open\[aria-disabled="true"\]:not\(:hover, :focus-visible\) \{\s*background: transparent;\s*opacity: 0\.55;/,
  );
});

// Fix round 1, R1: the timeline rail runs down every History list, with a dot at each entry and a destructive one for a rejection.
it("draws the timeline rail in the full view, in Compact and in the tab", () => {
  expect(view).toMatch(
    /\.history-view \.history-records::before \{[^}]*width: 1\.5px/,
  );
  expect(view).toMatch(
    /\.history-view \.history-records li::before \{[^}]*border-radius: 9999px/,
  );
  expect(view).toMatch(
    /\.history-view \.history-records li\[data-rejected\]::before \{[^}]*var\(--destructive\)/,
  );
  expect(tabs).toMatch(
    /\.history-panel \.history-records::before \{[^}]*width: 1\.5px/,
  );
  expect(tabs).toMatch(
    /\.history-panel \.history-records li\[data-rejected\]::before \{[^}]*var\(--destructive\)/,
  );
});

const compact = readFileSync(
  new URL("../src/tasks/task-editor-compact.css", import.meta.url),
  "utf8",
);

// Fix round 1, R3: a drill-in's header is the Task's title on the left, the section's name on the right, then the menu.
it("puts the section's name at the right of the History header, after a way back that can shrink", () => {
  expect(view).toMatch(/\.history-view-bar \{[^}]*display: flex;/);
  expect(view).toMatch(
    /\.history-view-bar \.history-view-back \{[^}]*max-width: 60%/,
  );
  expect(view).toMatch(
    /\.history-view-back-title \{[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap/,
  );
  expect(view).toMatch(
    /\.history-view-name \{[^}]*margin-inline-start: auto;[^}]*white-space: nowrap/,
  );
});

it("puts the section's name at the right of the Dependencies header, as in History", () => {
  expect(compact).toMatch(
    /\.task-editor-heading\[data-section\] > \.shell-control:first-child \{[^}]*max-width: 60%/,
  );
  expect(compact).toMatch(
    /\.task-editor-back-title \{[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap/,
  );
  expect(compact).toMatch(
    /\.task-editor-section-name \{[^}]*margin-inline-start: auto;[^}]*white-space: nowrap/,
  );
});

const shell = readFileSync(
  new URL("../src/shell/shell.css", import.meta.url),
  "utf8",
);

// Fix round 1, R2: the full History view takes the main pane's room beside the details.
it("lets the record in the Shell's main pane take the room the list had", () => {
  expect(shell).toMatch(/\.shell-record \{\s*min-width: 0;\s*flex: 1;\s*\}/);
});

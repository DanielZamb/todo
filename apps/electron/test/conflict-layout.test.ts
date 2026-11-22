import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";

// The layout rules of the conflict states, read from the stylesheets (the renderer has no
// layout engine under test; the native frames are the proof in a real window).
const read = (name: string) =>
  readFileSync(
    new URL(`../src/tasks/${name}`, import.meta.url),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");
const dialog = read("series-dialog.css");
const view = read("conflict-view.css");
const editor = read("task-editor.css");
const normal = (text: string) => text.replace(/\s+/g, " ").trim();
// A selector list split at its top-level commas (not the ones inside :is(...)).
function topLevel(list: string) {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of list) {
    if (character === "(") depth++;
    if (character === ")") depth--;
    if (character === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else current += character;
  }
  return [...parts, current];
}
// The body of the first rule whose selector list contains `selector`, in `css` (outside a media query
// unless `inside` says otherwise).
function body(css: string, selector: string, inside?: string) {
  const scope = inside
    ? (css.slice(css.indexOf(inside)).match(/\{([\s\S]*)$/)?.[1] ?? "")
    : css.slice(
        0,
        css.indexOf("@media") < 0 ? undefined : css.indexOf("@media"),
      );
  for (const [, list = "", rules = ""] of scope.matchAll(
    /([^{}]+)\{([^{}]*)\}/g,
  ))
    if (topLevel(list).some((part) => normal(part) === selector))
      return normal(rules);
  return undefined;
}

const compact = "@media (width < 680px)";

it("gives the Series dialog one scroll region for the whole body and keeps the title and the footer put around it", () => {
  expect(body(dialog, ".series-dialog")).toContain("display: flex");
  expect(body(dialog, ".series-dialog")).toContain("flex-direction: column");
  const scroll = body(dialog, ".series-scroll") ?? "";
  expect(scroll).toContain("flex: 1");
  expect(scroll).toContain("min-block-size: 0");
  expect(scroll).toContain("overflow-y: auto");
  expect(body(dialog, ".series-dialog > :is(header, footer)")).toBe(
    "flex: none;",
  );
});

it("lets neither column scroll on its own, in Wide or in Compact: that cut a control in half", () => {
  for (const selector of [".series-controls", ".series-side", ".series-body"])
    expect(body(dialog, selector) ?? "", selector).not.toContain("overflow");
  expect(body(dialog, ".series-dialog", compact) ?? "").not.toContain(
    "overflow",
  );
  expect(body(dialog, ".series-scroll", compact) ?? "").not.toContain(
    "overflow: visible",
  );
});

it("puts the two columns side by side in Wide and stacks them in Compact, still inside the one scroll region", () => {
  expect(body(dialog, ".series-body")).toContain(
    "grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr)",
  );
  expect(body(dialog, ".series-body", compact)).toBe(
    "grid-template-columns: minmax(0, 1fr);",
  );
  // No grid rows on the dialog any more: the rows were what pushed the footer out of a Wide dialog.
  expect(body(dialog, ".series-dialog")).not.toContain("grid-template-rows");
  expect(normal(dialog)).not.toContain(".series-dialog > .series-");
});

it("pins the Conflict resolution view's footer under its one scroll region, in the pane and in the dialog", () => {
  expect(body(view, ".conflict-view")).toContain("display: flex");
  expect(body(view, ".conflict-view")).toContain("flex-direction: column");
  const scroll = body(view, ".conflict-scroll") ?? "";
  expect(scroll).toContain("flex: 1");
  expect(scroll).toContain("min-height: 0");
  expect(scroll).toContain("overflow-y: auto");
  expect(body(view, ".conflict-foot")).toContain("flex: none");
  expect(body(view, '.conflict-view[data-host="pane"]')).toBe(
    "height: 100dvh;",
  );
  expect(body(view, '.conflict-view[data-host="dialog"]')).toContain("flex: 1");
  // Nothing else in the view scrolls.
  expect((normal(view).match(/overflow-y: auto/g) ?? []).length).toBe(1);
});

it("uses amber only for what a standing conflict says: the eyebrow, the badge of an overlap, the differing words and the choice owed", () => {
  const allowed = [
    ".conflict-eyebrow",
    ".conflict-refreshed",
    '.conflict-changes li[data-status="conflict"]',
    '.conflict-changes li[data-status="conflict"] .change-badge',
    ".resolution-value mark",
    ".rule-card .preset-glyph i[data-diff]",
    '.conflict-result div[data-status="conflict"] .result-source',
  ];
  const rules = [...view.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const amber = rules.filter(([, , rule = ""]) =>
    /--(tint-)?warning/.test(rule),
  );
  expect(amber.length).toBeGreaterThan(0);
  for (const [, list = ""] of amber)
    for (const part of topLevel(list)) expect(allowed).toContain(normal(part));
  // Green says what was chosen, and nothing before the choice.
  expect(
    body(view, '.resolution-option[data-slot][aria-checked="true"]'),
  ).toContain("border-color: var(--primary)");
});

it("draws the editor's note as amber, and it is the only editor style left of the old flow", () => {
  expect(body(editor, ".task-conflict")).toContain(
    "background: var(--tint-warning)",
  );
  for (const gone of [
    "data-blocked",
    "conflict-rows",
    ".task-conflict dl",
    ".task-conflict h3",
  ])
    expect(normal(editor)).not.toContain(gone);
});

it("draws the conflict note's buttons as the footer's, so Review conflict reads as the dialog's own", () => {
  for (const state of [
    "",
    '[data-variant="solid"]',
    ':is(:disabled, [aria-disabled="true"])',
  ]) {
    const selector = `.series-conflict-actions [data-slot="button"]${state}`;
    expect(
      normal(dialog)
        .split("{")
        .some((part) => part.includes(selector)),
      selector,
    ).toBe(true);
  }
  for (const gone of [".series-conflict-block h3", ".conflict-rows"])
    expect(normal(dialog)).not.toContain(gone);
});

it("draws Keep all mine, Keep all theirs and Not now as plain text buttons and Save resolution as the one filled button, grey while it is unavailable", () => {
  const ghost = body(view, '.conflict-bulk [data-slot="button"]') ?? "";
  expect(ghost).toContain("border-color: transparent");
  expect(ghost).toContain("background: transparent");
  expect(
    body(
      view,
      '.conflict-foot [data-slot="button"]:not([data-variant="solid"])',
    ),
  ).toBe(ghost);
  const rest =
    body(
      view,
      '.conflict-foot [data-slot="button"][data-variant="solid"]:is( :disabled, [aria-disabled="true"], [data-disabled] )',
    ) ?? "";
  expect(rest).toContain("background: var(--muted)");
  expect(rest).toContain("color: var(--muted-foreground)");
  // It is the resting grey, not a dimmed button, and Back to the Task is plain foreground text.
  expect(rest).toContain("opacity: 1");
  expect(body(view, ".conflict-back")).toContain("color: var(--foreground)");
  // The filled button has no ghost rule of its own: its resting look is ui-sdk's solid button.
  expect(
    body(view, '.conflict-foot [data-slot="button"][data-variant="solid"]'),
  ).toBeUndefined();
});

it("leaves a gap under the resolved notice, so the Task's title is not pushed against it", () => {
  expect(body(editor, ".task-resolved")).toContain(
    "margin: var(--near) var(--group) var(--group)",
  );
});

it("draws an unavailable Series footer button at 0.6, so a held Save Series reads as the round-3 grey", () => {
  const rule = [...dialog.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
    ([, list = ""]) =>
      normal(list).includes(
        '.series-footer [data-slot="button"]:is(:disabled, [aria-disabled="true"])',
      ),
  );
  expect(rule?.[2]).toContain("opacity: 0.6");
});

it("keeps the footer's words from wrapping into its buttons, Compact Dark included", () => {
  expect(body(view, ".conflict-foot > :first-child")).toContain(
    "min-inline-size: 0",
  );
  expect(body(view, '.conflict-foot [data-slot="button"]')).toContain(
    "flex: none",
  );
  expect(body(view, '.conflict-foot [data-slot="button"]')).toContain(
    "white-space: nowrap",
  );
});

it("keeps the returning note clear of the panel's top edge when it scrolls itself into view", () => {
  expect(body(editor, ".task-conflict")).toContain(
    "scroll-margin-block-start: calc(var(--group) + var(--near))",
  );
  expect(body(editor, ".task-editor-body")).toContain(
    "scroll-padding-block: var(--near)",
  );
});

it("draws Save changes as the dimmed primary at 0.6 while a conflict stands, over the resting rules", () => {
  const held = normal(
    body(editor, '.task-editor-foot [data-slot="button"][data-held]') ?? "",
  );
  expect(held).toContain("opacity: 0.6");
  expect(held).toContain("cursor: default");
  // It comes after the unavailable rule, so it is the one that applies when both are set.
  expect(editor.indexOf('[data-slot="button"][data-held]')).toBeGreaterThan(
    editor.indexOf('[data-slot="button"]:is(:disabled, [data-disabled])'),
  );
});

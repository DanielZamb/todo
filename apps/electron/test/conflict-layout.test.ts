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

it("draws a refused editor Save as the dimmed primary Save Series uses, and keeps it as the solid button", () => {
  const dim = body(
    editor,
    '.task-editor-foot [data-slot="button"][data-blocked]',
  );
  expect(dim).toContain("opacity: 0.6");
  const seriesDim = normal(
    dialog.match(
      /\.series-footer \[data-slot="button"\]:is\(:disabled, \[aria-disabled="true"\]\)[^{]*\{([^}]*)\}/,
    )?.[1] ?? "",
  );
  expect(seriesDim).toContain("opacity: 0.6");
  // It dims; it does not repaint: the primary fill and the label colour come from the solid rule.
  expect(dim).not.toMatch(/background|color:/);
});

it("gives the dialog four rows so the columns give way and the footer stays on the screen", () => {
  expect(body(dialog, ".series-dialog")).toContain(
    "grid-template-rows: auto auto minmax(0, 1fr) auto",
  );
  expect(body(dialog, ".series-dialog > header")).toBe("grid-row: 1;");
  expect(body(dialog, ".series-dialog > .series-conflict-block")).toBe(
    "grid-row: 2;",
  );
  expect(
    body(dialog, ".series-dialog > :is(.series-controls, .series-side)"),
  ).toBe("grid-row: 3;");
  expect(body(dialog, ".series-dialog > footer")).toBe("grid-row: 4;");
});

it("in Compact keeps the conflict ahead of the controls: row 2, then controls 3, rhythm 4, footer 5", () => {
  const compact = "@media (width < 680px)";
  expect(body(dialog, ".series-dialog", compact)).toContain(
    "grid-template-rows: auto auto auto auto auto",
  );
  expect(body(dialog, ".series-dialog > .series-controls", compact)).toBe(
    "grid-row: 3;",
  );
  expect(body(dialog, ".series-dialog > .series-side", compact)).toBe(
    "grid-row: 4;",
  );
  expect(body(dialog, ".series-dialog > footer", compact)).toBe("grid-row: 5;");
});

it("draws the conflict block's buttons as the footer's, so Review conflict and Start from Version N read as the dialog's own", () => {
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
});

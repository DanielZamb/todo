import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";

// Candidate 16's focus rule (index.css:215-228 at 1a4448eb):
//   :is(button, a[href], input, textarea, select, [role=radio], [role=checkbox], [role=tab],
//   [role=switch]):focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
// Every focusable control of the Series dialog must have it, and the controls that have a border of their
// own in c16 (shadcn focus-visible:border-ring) turn their edge to the ring colour as well.
const css = readFileSync(
  new URL("../src/tasks/series-dialog.css", import.meta.url),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");
const normal = (text: string) =>
  text.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")").trim();
// A selector list split at its top-level commas, each part normalised.
const parts = (selector: string) => {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of selector) {
    if (character === "(") depth++;
    if (character === ")") depth--;
    if (character === "," && depth === 0) {
      out.push(normal(current));
      current = "";
    } else current += character;
  }
  out.push(normal(current));
  return out;
};
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
  ([, selector = "", body = ""]) => ({
    parts: parts(selector),
    body: normal(body),
  }),
);
const rulesFor = (selector: string) =>
  rules.filter((rule) => rule.parts.includes(selector));

const outlined = [
  '.preset-cards > [data-slot="radio"]:focus-visible',
  '.weekdays > [data-slot="toggle"]:focus-visible',
  ".series-start:focus-visible",
  '.series-depends [data-slot="button"]:focus-visible',
  '.series-footer [data-slot="button"]:focus-visible',
  '.series-conflict-actions [data-slot="button"]:focus-visible',
  '.series-dialog [data-slot="dialog-close"]:focus-visible',
  '.series-start-calendar :is([data-slot="calendar-previous"], [data-slot="calendar-next"]):focus-visible',
  ".series-day-of-month input:focus-visible",
  ".series-select select:focus-visible",
  '.series-start-calendar [data-slot="calendar-day"]:focus-visible',
] as const;
const edged = outlined.filter(
  (selector) =>
    !selector.startsWith(".preset-cards") && !selector.startsWith(".weekdays"),
);

it.each(outlined)(
  "%s takes c16's 2px ring outline at a 2px offset",
  (selector) => {
    const bodies = rulesFor(selector).map((rule) => rule.body);
    expect(bodies.length, selector).toBeGreaterThan(0);
    expect(
      bodies.some(
        (body) =>
          body.includes("outline: 2px solid var(--ring)") &&
          body.includes("outline-offset: 2px"),
      ),
      selector,
    ).toBe(true);
  },
);

it.each(edged)(
  "%s also turns its own edge to the ring colour (shadcn border-ring)",
  (selector) => {
    expect(
      rulesFor(selector).some((rule) =>
        rule.body.includes("box-shadow: inset 0 0 0 1px var(--ring)"),
      ),
      selector,
    ).toBe(true);
  },
);

it("leaves a pattern card's and a Days toggle's own edge alone: they have no border width in c16", () => {
  for (const selector of [
    '.preset-cards > [data-slot="radio"]:focus-visible',
    '.weekdays > [data-slot="toggle"]:focus-visible',
  ])
    for (const rule of rulesFor(selector))
      expect(rule.body).not.toContain("box-shadow");
});

it("uses no custom ring strength: the tailwind ring is cancelled by c16's rule", () => {
  expect(css).not.toContain("--series-ring");
});

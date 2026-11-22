import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";

const css = readFileSync(
  new URL("../src/tasks/series-dialog.css", import.meta.url),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

// Candidate 16's focus-visible treatment (shadcn: border-ring ring-3 ring-ring/50 on an input or a
// select, ring-ring/30 on a button, a toggle and the calendar's buttons; c16's 2px outline on the
// Days toggles). Every focusable control of the Series dialog must have a rule for it.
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
const focusRule = (selector: string) =>
  rules.find((rule) => rule.parts.includes(selector));

const ringed = [
  ['.preset-cards > [data-slot="radio"]:focus-visible', "--series-ring-30"],
  [".series-start:focus-visible", "--series-ring-30"],
  ['.series-depends [data-slot="button"]:focus-visible', "--series-ring-30"],
  ['.series-footer [data-slot="button"]:focus-visible', "--series-ring-30"],
  [
    '.series-dialog [data-slot="dialog-close"]:focus-visible',
    "--series-ring-30",
  ],
  [
    '.series-start-calendar :is([data-slot="calendar-previous"], [data-slot="calendar-next"]):focus-visible',
    "--series-ring-30",
  ],
  [".series-day-of-month input:focus-visible", "--series-ring-50"],
  [".series-select select:focus-visible", "--series-ring-50"],
  [
    '.series-start-calendar [data-slot="calendar-day"]:focus-visible',
    "--series-ring-50",
  ],
] as const;

it.each(ringed)(
  "%s draws c16's ring when it takes keyboard focus",
  (selector, ring) => {
    const rule = focusRule(selector);
    expect(rule, selector).toBeDefined();
    expect(rule?.body).toContain("var(--ring)");
    expect(rule?.body).toContain(`var(${ring})`);
    expect(rule?.body).toContain("outline: none");
  },
);

it("keeps a selected pattern card's primary edge under its ring", () => {
  const rule = focusRule(
    '.preset-cards > [data-slot="radio"][aria-checked="true"]:focus-visible',
  );
  expect(rule?.body).toContain("inset 0 0 0 2px var(--primary)");
  expect(rule?.body).toContain("var(--series-ring-30)");
});

it("outlines the Days toggles as c16 does: 2px at a 2px offset", () => {
  const rule = focusRule('.weekdays > [data-slot="toggle"]:focus-visible');
  expect(rule?.body).toContain("outline: 2px solid var(--ring)");
  expect(rule?.body).toContain("outline-offset: 2px");
});

// Every control that uses a ring strength must have it defined on an ancestor: the dialog's element, or
// the Starts calendar's popover, which is rendered in the top layer outside the dialog's element. A
// `var()` with no definition makes the whole box-shadow invalid at computed-value time and draws nothing.
it("defines each ring strength on the element that owns every control that uses it", () => {
  const definers = rules.find((rule) =>
    rule.body.includes("--series-ring-30:"),
  );
  expect(definers?.parts).toEqual([".series-dialog", ".series-start-calendar"]);
  const users = rules.filter((rule) =>
    /var\(--series-ring-(30|50)\)/.test(rule.body),
  );
  expect(users.length).toBeGreaterThan(0);
  for (const rule of users)
    for (const part of rule.parts) {
      const owner = part.includes(".series-start-calendar")
        ? ".series-start-calendar"
        : ".series-dialog";
      expect(definers?.parts, part).toContain(owner);
    }
});

it("defines the two ring strengths from the ring token at 30% and 50%", () => {
  expect(css).toContain(
    "--series-ring-30: 0 0 0 3px color-mix(in oklch, var(--ring) 30%, transparent)",
  );
  expect(css).toContain(
    "--series-ring-50: 0 0 0 3px color-mix(in oklch, var(--ring) 50%, transparent)",
  );
});

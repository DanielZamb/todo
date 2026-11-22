import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { chooseHeading } from "./conflict-view-model.ts";
import { RuleCard } from "./rule-card.tsx";

const mine = "FREQ=WEEKLY;BYDAY=MO,TU,WE,FR,SU";
const theirs = "FREQ=WEEKLY;BYDAY=MO,WE,SU";
const marks = (html: string) =>
  [...html.matchAll(/<mark>([^<]*)<\/mark>/g)].map(([, text]) => text);

it("draws the dialog's own glyph with the differing days marked: Tue and Fri on yours, nothing on theirs", () => {
  const yours = renderToStaticMarkup(<RuleCard value={mine} other={theirs} />);
  const latest = renderToStaticMarkup(<RuleCard value={theirs} other={mine} />);
  expect(yours).toContain('class="preset-glyph" data-preset="weekly"');
  // Seven slots, Mon Tue Wed Fri Sun on, Tue and Fri also marked.
  expect(yours.match(/<i[ >]/g)).toHaveLength(7);
  expect(yours.match(/data-on="true"/g)).toHaveLength(5);
  expect(yours.match(/data-diff="true"/g)).toHaveLength(2);
  expect(latest.match(/data-on="true"/g)).toHaveLength(3);
  expect(latest).not.toContain("data-diff");
});

it("marks the days and the RRULE entries one by one, never the whole rule", () => {
  const yours = renderToStaticMarkup(<RuleCard value={mine} other={theirs} />);
  // The day names and the RRULE entries: TU and FR twice, each its own mark.
  expect(marks(yours)).toEqual(["Tue", "Fri", "TU", "FR"]);
  expect(yours).toContain(
    '<code class="rule-text"><span>FREQ=WEEKLY;BYDAY=MO,</span><mark>TU</mark><span>,WE,</span><mark>FR</mark><span>,SU</span></code>',
  );
  expect(
    marks(renderToStaticMarkup(<RuleCard value={theirs} other={mine} />)),
  ).toEqual([]);
});

it("says the step as the rule to keep when the rule is the only overlap, and keeps the other headings", () => {
  expect(chooseHeading(["rule"])).toBe("Choose the rule to keep");
  expect(chooseHeading(["title"])).toBe("Choose the title to keep");
  expect(chooseHeading(["title", "rule"])).toBe("Choose each field to keep");
  expect(chooseHeading(["priority"])).toBe("Choose each field to keep");
});

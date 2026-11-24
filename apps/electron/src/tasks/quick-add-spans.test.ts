import { expect, it } from "@effect/vitest";
import { quickAddSpans } from "./quick-add-spans.ts";

it("spans priority, tags, quoted projects, dates, and clocks while keeping quoted title words as title", () => {
  expect(
    quickAddSpans('Pay "tomorrow" p1 tomorrow 3pm #bills @"Home Office"').map(
      (span) => [
        span.kind,
        'Pay "tomorrow" p1 tomorrow 3pm #bills @"Home Office"'.slice(
          span.start,
          span.end,
        ),
      ],
    ),
  ).toEqual([
    ["title", "Pay"],
    ["title", '"tomorrow"'],
    ["priority", "p1"],
    ["due", "tomorrow 3pm"],
    ["tag", "#bills"],
    ["project", '@"Home Office"'],
  ]);

  expect(
    quickAddSpans("Plan scheduled:friday due 2026-12-01").map((span) => [
      span.kind,
      "Plan scheduled:friday due 2026-12-01".slice(span.start, span.end),
    ]),
  ).toEqual([
    ["title", "Plan"],
    ["scheduled", "scheduled:friday"],
    ["due", "due 2026-12-01"],
  ]);

  expect(quickAddSpans("Plain task title")).toEqual([
    { start: 0, end: 5, kind: "title" },
    { start: 6, end: 10, kind: "title" },
    { start: 11, end: 16, kind: "title" },
  ]);
});

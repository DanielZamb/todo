import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MatchText } from "../../../src/search/match-text.tsx";

it("marks the original Unicode without moving through its surrogate pairs or folding it", () => {
  expect(
    renderToStaticMarkup(
      <MatchText
        text="😀 Straße and 𝐀"
        field="title"
        matches={[
          { field: "title", start: 3, end: 9 },
          { field: "title", start: 14, end: 16 },
          { field: "description", start: 0, end: 3 },
        ]}
      />,
    ),
  ).toBe(
    '😀 <mark class="task-search-match">Straße</mark> and <mark class="task-search-match">𝐀</mark>',
  );
});

it("P2-3: clamps negative, out-of-bounds, overlapping, and out-of-order ranges without duplicating text", () => {
  expect(
    renderToStaticMarkup(
      <MatchText
        text="Alpha Beta"
        field="title"
        matches={[
          { field: "title", start: -3, end: 5 },
          { field: "title", start: 3, end: 8 },
          { field: "title", start: 2, end: 4 },
          { field: "title", start: 9, end: 6 },
          { field: "title", start: 8, end: 99 },
        ]}
      />,
    ),
  ).toBe(
    '<mark class="task-search-match">Alpha</mark><mark class="task-search-match"> Be</mark><mark class="task-search-match">ta</mark>',
  );

  expect(
    renderToStaticMarkup(
      <MatchText
        text="Alpha Beta"
        field="title"
        matches={[
          { field: "title", start: 6, end: 10 },
          { field: "title", start: 0, end: 5 },
        ]}
      />,
    ),
  ).toBe('Alpha <mark class="task-search-match">Beta</mark>');
});

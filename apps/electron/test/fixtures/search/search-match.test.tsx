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

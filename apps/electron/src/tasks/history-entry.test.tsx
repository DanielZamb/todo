import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HistoryEntry } from "./history-view.tsx";

// With no Task open, a recovery after a write of unknown outcome is the one way into History: the entry button.
it("draws the recovery entry as Open History, and disabled while History cannot be read", () => {
  const enabled = renderToStaticMarkup(
    <HistoryEntry disabled={false} open={() => {}} />,
  );
  expect(enabled).toMatch(/<button[^>]*task-history-trigger[^>]*>Open History/);
  expect(enabled).not.toMatch(/<button[^>]*disabled/);
  expect(
    renderToStaticMarkup(<HistoryEntry disabled open={() => {}} />),
  ).toMatch(/<button[^>]*disabled/);
});

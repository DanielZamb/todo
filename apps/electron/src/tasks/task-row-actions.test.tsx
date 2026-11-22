import { expect, it } from "@effect/vitest";
import { copyFeedbackPlacement } from "./task-row-actions.tsx";

it("places the only Copy confirmation inside the open menu", () => {
  expect(copyFeedbackPlacement("Task id copied", true)).toEqual({
    menu: "Task id copied",
    row: undefined,
  });
});

it("places the only Copy confirmation in the row after the menu closes", () => {
  expect(copyFeedbackPlacement("Task id copied", false)).toEqual({
    menu: undefined,
    row: "Task id copied",
  });
});

it("renders no Copy confirmation before the bridge acknowledges a copy", () => {
  for (const open of [false, true]) {
    expect(copyFeedbackPlacement(undefined, open)).toEqual({
      menu: undefined,
      row: undefined,
    });
  }
});

import { expect, it } from "@effect/vitest";
import { moreListView } from "./more-list.tsx";

it("shows a short list whole, with no button", () => {
  expect(moreListView(0, 5, 0)).toEqual({ shown: 0, label: undefined });
  expect(moreListView(5, 5, 0)).toEqual({ shown: 5, label: undefined });
  expect(moreListView(6, 5, 0)).toEqual({ shown: 6, label: undefined });
});

it("shows the first rows, then all of a middling list, then the first rows again", () => {
  expect(moreListView(12, 5, 0)).toEqual({ shown: 5, label: "Show all 12" });
  expect(moreListView(12, 5, 50)).toEqual({ shown: 12, label: "Show fewer" });
});

it("shows a very long list in steps", () => {
  expect(moreListView(120, 5, 0)).toEqual({
    shown: 5,
    label: "Show 50 more of 120",
  });
  expect(moreListView(120, 5, 50)).toEqual({
    shown: 55,
    label: "Show 50 more of 120",
  });
  expect(moreListView(120, 5, 100)).toEqual({
    shown: 105,
    label: "Show all 120",
  });
  expect(moreListView(120, 5, 150)).toEqual({
    shown: 120,
    label: "Show fewer",
  });
});

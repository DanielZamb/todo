import { expect, it } from "@effect/vitest";
import { growingStep, grownTo, rowsToFill } from "./growing-list.ts";

it("takes more rows only near the end of the ones it has", () => {
  const height = growingStep * 46;
  expect(grownTo(growingStep, 480, 500, height)).toBe(growingStep);
  expect(grownTo(growingStep, 480, height - 100, height)).toBe(2 * growingStep);
});

it("stops growing when every row is drawn", () => {
  expect(grownTo(growingStep, growingStep, 5000, 5000)).toBe(growingStep);
  expect(grownTo(growingStep, 12, 500, 500)).toBe(growingStep);
});

it("starts with enough rows to fill the window and leave some to scroll to", () => {
  for (const height of [400, 768, 900, 1440, 2160])
    expect(rowsToFill(height) * 44).toBeGreaterThan(height);
  expect(rowsToFill(900)).toBe(22);
  expect(rowsToFill(4000)).toBe(growingStep);
});

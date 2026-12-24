import { expect, it } from "@effect/vitest";
import { growingStep, grownTo } from "./growing-list.ts";

it("takes more rows only near the end of the ones it has", () => {
  const height = growingStep * 46;
  expect(grownTo(growingStep, 480, 500, height)).toBe(growingStep);
  expect(grownTo(growingStep, 480, height - 100, height)).toBe(2 * growingStep);
});

it("stops growing when every row is drawn", () => {
  expect(grownTo(growingStep, growingStep, 5000, 5000)).toBe(growingStep);
  expect(grownTo(growingStep, 12, 500, 500)).toBe(growingStep);
});

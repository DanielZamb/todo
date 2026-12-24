import { expect, it } from "vitest";
import { stageTotal } from "../src/stage-total.ts";

it("reports one timing for every run of a step", () => {
  const total = stageTotal();
  expect(total.timing()).toBeUndefined();
  const before = performance.now();
  const results = Array.from({ length: 960 }, (_, index) =>
    total.measure(() => index),
  );
  const elapsed = performance.now() - before;
  expect(results).toHaveLength(960);
  const timing = total.timing();
  expect(timing?.outcome).toBe("completed");
  expect(timing?.start_ms).toBeGreaterThanOrEqual(before);
  expect(timing?.duration_ms).toBeLessThanOrEqual(elapsed);
});

it("keeps a failed step's time and outcome, and lets its error through", () => {
  const total = stageTotal();
  expect(() =>
    total.measure(() => {
      throw new Error("too broad");
    }),
  ).toThrow("too broad");
  total.measure(() => undefined);
  expect(total.timing()?.outcome).toBe("failed");
});

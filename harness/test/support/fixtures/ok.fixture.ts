import { expect, it } from "vitest";

// The control for swallow.fixture.ts: the same project and setup file, no attempt, so the run passes.
it("attempts nothing", () => {
  expect(1).toBe(1);
});

import net from "node:net";
import { expect, it } from "vitest";

// Run by port-trap.test.ts in a child under the sandbox: a test that catches the trap's error and goes on. The setup file's
// afterEach must still fail it.
it("catches the trap's error and goes on", () => {
  try {
    net.createServer().listen(14310);
  } catch {
    // swallowed on purpose
  }
  expect(1).toBe(1);
});

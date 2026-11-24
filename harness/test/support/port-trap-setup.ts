import { afterEach, expect } from "vitest";
import { installPortTrap } from "./port-trap.ts";

// The port-free project's setup file (P1 13717444): every test file of the project runs with the port trap installed, and a test
// that caught the trap's error still fails in `afterEach`, naming what was attempted.
const trap = installPortTrap({
  file: () => expect.getState().testPath ?? "(a port-free test file)",
});

afterEach(() => {
  const attempts = trap.take();
  if (attempts.length === 0) return;
  throw new Error(
    `The port trap fired ${attempts.length} time(s), even though the test went on: ${attempts
      .map(({ kind, detail, file }) => `${kind} ${detail} in ${file}`)
      .join("; ")}`,
  );
});

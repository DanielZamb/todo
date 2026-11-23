import { expect, it } from "@effect/vitest";
import {
  endpointOf,
  needsUpdate,
  statusWords,
} from "../../src/managed-server/report.ts";

// The report's pure rules (P2 36eba94c), candidate 15's words and rule.
const build = (id: string, contract = "c1") => ({ build: id, contract });

it.each([
  [{ installed: false, loaded: false }, "Not installed"],
  [{ installed: true, loaded: false }, "Installed, not running"],
  [{ installed: true, loaded: true }, "Running"],
  [{ installed: false, loaded: true }, "Running"],
])("says %j as %s", (state, words) => {
  expect(statusWords(state)).toBe(words);
});

it("serves the loopback address of a port, and none for port 0 or no configuration", () => {
  const at = (port: number) => ({
    executable: "/scratch/s",
    database: "/scratch/d",
    port,
  });
  expect(endpointOf(at(4311))).toBe("http://127.0.0.1:4311");
  expect(endpointOf(at(1))).toBe("http://127.0.0.1:1");
  expect(endpointOf(at(0))).toBeNull();
  expect(endpointOf(null)).toBeNull();
});

it("needs an update when something is installed and its build is unknown or differs from the bundled one", () => {
  expect(needsUpdate(true, build("a"), build("a"))).toBe(false);
  expect(needsUpdate(true, build("a"), build("b"))).toBe(true);
  expect(needsUpdate(true, build("a", "c1"), build("a", "c2"))).toBe(true);
  expect(needsUpdate(true, null, build("a"))).toBe(true);
  expect(needsUpdate(true, build("a"), null)).toBe(true);
  expect(needsUpdate(false, build("a"), build("b"))).toBe(false);
  expect(needsUpdate(false, null, null)).toBe(false);
});

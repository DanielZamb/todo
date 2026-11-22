import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import {
  binderChains,
  readTree,
  renderLeased,
  testFiles,
} from "../src/binder-reach.ts";

// The port-free project (P1 13717444): which test files run without the 14310 lease, and that the list of those that do is what the
// code gives. Membership is proved two ways. Here, statically: the leased list equals the test files that reach a binder by name
// (harness/src/binder-reach.ts), and the two vitest projects, as vitest itself resolves them, hold every test file exactly once.
// At run time: the port trap (test/support/port-trap.ts) throws on any attempt to bind 14310 or 4310 from the port-free project.
const repository = fileURLToPath(new URL("../../", import.meta.url));
const harness = join(repository, "harness");
const leasedFile = join(harness, "test/support/leased.json");

const project = (name: string) => {
  const run = spawnSync(
    process.execPath,
    [
      "--bun",
      join(harness, "node_modules/vitest/vitest.mjs"),
      "list",
      "--filesOnly",
      "--project",
      name,
    ],
    {
      cwd: harness,
      encoding: "utf8",
      env: { ...process.env, NO_COLOR: "1" },
      timeout: 90_000,
    },
  );
  expect(run.status, run.stderr).toBe(0);
  return run.stdout
    .split("\n")
    .map((line) => line.trim().replace(/^\[[^\]]+\]\s*/u, ""))
    .filter((line) => line.endsWith(".test.ts"))
    .map((line) => (line.startsWith("/") ? relative(harness, line) : line))
    .map((line) => line.replace(/^\.\//u, ""))
    .sort();
};
const all = testFiles(repository).map((path) =>
  path.replace(/^harness\//u, ""),
);

it("keeps the leased list as the code gives it", () => {
  const given = renderLeased(binderChains(readTree(repository)));
  expect(
    readFileSync(leasedFile, "utf8"),
    "harness/test/support/leased.json is stale: run bun harness/scripts/port-free-leased.ts --write",
  ).toBe(given);
});

it("has a test file only where a project looks for it", () => {
  expect(all.length).toBeGreaterThan(0);
  expect(all.filter((path) => !/^test\/[^/]+\.test\.ts$/u.test(path))).toEqual(
    [],
  );
});

it("holds every test file in exactly one project, the leased ones only in the leased project", () => {
  const leased = Object.keys(
    (JSON.parse(readFileSync(leasedFile, "utf8")) as { leased: object }).leased,
  ).sort();
  const portFree = project("port-free");
  const leasedProject = project("leased");
  expect(portFree.length, "the port-free project is empty").toBeGreaterThan(0);
  expect(leasedProject).toEqual(leased);
  expect(portFree.filter((path) => leased.includes(path))).toEqual([]);
  expect([...portFree, ...leasedProject].sort()).toEqual(all);
});

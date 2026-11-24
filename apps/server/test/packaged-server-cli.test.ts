import { readdirSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { CONTRACT_ID } from "@todo/contract";
import { parseServerVersion } from "@todo/contract/lifecycle";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import {
  calls,
  fakeLaunchd,
  flushCalls,
  runServer,
} from "./fixtures/fake-launchctl.ts";
import { copyServer } from "./fixtures/packaged-lifecycle.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";

// The compiled server's command line, on a copy of the binary with NO Engine
// beside it (serving would stop at once, exit 78, for want of one), a scratch
// HOME, and a fake launchctl alone on PATH. Nothing here reaches a real
// launchctl, binds a port or opens a database.
describe.skipIf(!binary)("the compiled todo-server's command line", () => {
  it("prints its identity for --version alone, before any configuration, Engine, service or database", {
    timeout: 30_000,
  }, () => {
    const scratch = createScratchDirectory("m67-cli-");
    try {
      const lone = copyServer(binary, scratch.path, "lone", false);
      const fake = fakeLaunchd(scratch.path, "version");
      const before = readdirSync(fake.home);
      const run = runServer(lone, ["--version"], fake);
      expect(run.error).toBeUndefined();
      expect(run.status).toBe(0);
      expect(run.stderr).toBe("");
      const version = parseServerVersion(run.stdout);
      expect(version).not.toBeNull();
      expect(version?.contract).toBe(CONTRACT_ID);
      expect(run.stdout).toBe(
        `todo-server build=${version?.build} contract=${CONTRACT_ID}\n`,
      );
      expect(readdirSync(fake.home)).toEqual(before);
      expect(calls(fake)).toEqual([]);
    } finally {
      flushCalls();
      scratch.remove();
    }
  });

  it("refuses everything else that is not a verb, and a verb with more after it, with candidate 15's words and exit 1", {
    timeout: 30_000,
  }, () => {
    const scratch = createScratchDirectory("m67-cli-");
    try {
      const lone = copyServer(binary, scratch.path, "lone", false);
      const fake = fakeLaunchd(scratch.path, "usage");
      const before = readdirSync(fake.home);
      const usage =
        "todo-server: Usage: todo-server [install|uninstall|status]\n";
      for (const [args, stderr] of [
        [["bogus"], usage],
        [["--help"], usage],
        [["--version", "extra"], usage],
        [["bogus", "extra"], usage],
        [[""], usage],
        [["install", "extra"], "todo-server: Unexpected arguments\n"],
        [["uninstall", "--version"], "todo-server: Unexpected arguments\n"],
        [["status", "a", "b"], "todo-server: Unexpected arguments\n"],
      ] as const) {
        const run = runServer(lone, args, fake);
        expect(run.error).toBeUndefined();
        expect(run.status, JSON.stringify(args)).toBe(1);
        expect(run.stdout).toBe("");
        expect(run.stderr, JSON.stringify(args)).toBe(stderr);
      }
      // None of it opened a file in HOME or called launchctl.
      expect(readdirSync(fake.home)).toEqual(before);
      expect(calls(fake)).toEqual([]);
    } finally {
      flushCalls();
      scratch.remove();
    }
  });
});

import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "vitest";
import { homeIsolationViolations } from "../../../scripts/home-isolation-rule.ts";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

// The rule reads this file too, so the examples write _HOME.
const one = (text: string) =>
  homeIsolationViolations([
    {
      path: "apps/cli/test/x.test.ts",
      text: text.replaceAll("_HOME", "HOME"),
    },
  ]);

it("names an environment that sets HOME for a child and forgets USERPROFILE", () => {
  for (const text of [
    "spawnSync(cli, [], { env: { _HOME: home } });",
    "spawnSync(cli, [], { env: { ...process.env, _HOME: scratch.path } });",
    'const env = {\n  _HOME: join(root, "h"),\n  TODO_PORT: "0",\n};',
    "return { PATH: process.env.PATH, _HOME: home, TMPDIR: tmp };",
  ])
    expect(one(text), text).toEqual(["apps/cli/test/x.test.ts:1"]);
});

it("passes one that sets both, a type, and a value that is only compared", () => {
  for (const text of [
    "spawnSync(cli, [], { env: { _HOME: home, USERPROFILE: home } });",
    "type Env = { _HOME: string; PATH: string };",
    'expect(run.env).toEqual({ _HOME: "/scratch/home", PATH: "/bin" });',
    "const place = { _HOME: home };",
  ])
    expect(one(text), text).toEqual([]);
});

it("reads the lines a file has, not only its first", () => {
  expect(one("\n\nconst env = { _HOME: home };")).toEqual([
    "apps/cli/test/x.test.ts:3",
  ]);
});

it("holds what the rule rests on: a child given both finds the scratch home on this platform", () => {
  const scratch = createScratchDirectory("home-isolation-");
  try {
    const child = spawnSync(
      process.execPath,
      ["-e", 'console.log(require("node:os").homedir())'],
      {
        cwd: scratch.path,
        encoding: "utf8",
        timeout: 20_000,
        env: {
          HOME: join(scratch.path, "home"),
          USERPROFILE: join(scratch.path, "home"),
          PATH: process.env.PATH,
        },
      },
    );
    expect(child.stdout.trim()).toBe(join(scratch.path, "home"));
  } finally {
    scratch.remove();
  }
}, 30_000);

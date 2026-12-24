import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_PATCH_PROPERTY_FIXTURE;
const server = process.env.TODO_HTTP_TEST_SERVER;

function run(mode: "all" | "omit-d") {
  if (!binary || !server) throw new Error("Expected both packaged binaries");
  const scratch = createScratchDirectory("m37-v-");
  const home = join(scratch.path, "h");
  const tmp = join(scratch.path, "t");
  try {
    for (const dir of [home, tmp]) mkdirSync(dir, { mode: 0o700 });
    const result = spawnSync(binary, [mode, scratch.path, server], {
      cwd: home,
      env: {
        HOME: home,
        USERPROFILE: home,
        TMPDIR: tmp,
        PATH: process.env.PATH,
      },
      encoding: "utf8",
      timeout: 45000,
    });
    if (result.error) throw result.error;
    expect(result.signal).toBeNull();
    process.stdout.write(result.stdout);
    return result;
  } finally {
    scratch.remove();
  }
}

it.skipIf(!binary || !server)(
  "matches authorized full reads from every covered starting Cursor using the packaged Engine and public client",
  { timeout: 50000 },
  () => {
    const result = run("all");
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    const cases = result.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(cases).toContainEqual({
      name: "generated",
      engine: "3.54.1",
      result: [1, 23, 1337, 12648430].map((seed) => ({
        case: "generated",
        seed,
        starts: 21,
        targets: 21,
        issued: 22,
        pairs: 231,
      })),
    });
    expect(cases.map((entry) => entry.name).filter(Boolean)).toEqual([
      "generated",
      "literal",
      "order",
      "writer",
      "reset",
      "expired",
      "revoked",
      "series-cuts",
      "crash",
      "live",
      "spans",
    ]);
  },
);

it.skipIf(!binary || !server)(
  "fails on D when the actual completion Patch loses only its downstream graph row",
  { timeout: 50000 },
  () => {
    const result = run("omit-d");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("complete A graph D");
    expect(result.stderr).toMatch(/\+\s+energy: 10,/);
    expect(result.stderr).toMatch(/-\s+energy: 9,/);
  },
);

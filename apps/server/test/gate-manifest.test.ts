import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { checkManifest } from "../../../scripts/packaged/check.ts";
import { scanEnvReads } from "../../../scripts/packaged/env-scan.ts";
import {
  checkHostFiles,
  gateConditions,
} from "../../../scripts/packaged/host-files.ts";
import {
  loadManifest,
  type Manifest,
} from "../../../scripts/packaged/manifest.ts";

// The gate finds its files by searching for these words, so this file, which
// only writes about them, must not hold them whole.
const skip = `skip${"If"}`;
const run = `run${"If"}`;
const file = "apps/cli/test/sample.test.ts";

let root = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "todo-host-files-"));
  mkdirSync(join(root, dirname(file)), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true }));

const manifest = (over: Partial<Manifest> = {}): Manifest => ({
  roots: ["apps"],
  ambient: ["PATH"],
  builds: {},
  companions: {},
  env: { TODO_SAMPLE_BINARY: { unset: true } },
  files: {},
  host: { conditions: ["windows"], files: [file] },
  ...over,
});

const check = (text: string, value = manifest(), gated = [file]) => {
  writeFileSync(join(root, file), text);
  return checkHostFiles(root, value, gated, () => scanEnvReads(text));
};

it("agrees with this repository", { timeout: 30_000 }, () => {
  const repository = resolve(import.meta.dirname, "../../..");
  expect(checkManifest(repository, loadManifest(repository))).toEqual([]);
});

it("reads each condition whole, over nested calls and lines", () => {
  expect(
    gateConditions(
      `it.${skip}(!has(a) || b)("x", f);\ndescribe.${run}(\n  windows &&\n    c\n)("y", g);`,
    ),
  ).toEqual(["!has(a) || b", "windows && c"]);
});

it("accepts a file that only the operating system gates", () => {
  expect(check(`it.${run}(windows)("x", f);`)).toEqual([]);
});

it("refuses a condition nobody listed", () => {
  expect(
    check(`it.${run}(windows)("x", f); it.${skip}(!binary)("y", f);`),
  ).toEqual([`${file} gates on "!binary", which is not in host.conditions`]);
});

it("refuses a file that waits for a packaged input", () => {
  expect(
    check(
      `const windows = process.env.TODO_SAMPLE_BINARY; it.${run}(windows)("x", f);`,
    ),
  ).toEqual([
    `${file} reads TODO_SAMPLE_BINARY, which names a packaged input, so it belongs under files`,
  ]);
});

it("refuses entries that no longer apply", () => {
  expect(check("it('x', f);", manifest(), [])).toEqual([
    `scripts/packaged/tests.json names ${file}, which no longer uses ${skip} or ${run}`,
    'no host file gates on "windows"',
  ]);
  expect(
    check(
      `it.${run}(windows)("x", f);`,
      manifest({ files: { [file]: { id: "sample", mode: "outer" } } }),
    ),
  ).toEqual([`${file} is under both files and host.files`]);
});

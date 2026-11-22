import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "./context.ts";
import { childEnvironment, runGroup } from "./process.ts";

type Pin = { archive: string; version: string; sourceId: string };

const staleVersion = "3.51.2";
const staleSourceId =
  "2026-01-09 17:27:48 b270f8339eb13b504d0b2ba154ebca966b7dde08e40c3ed7d559749818cb2075";

function replaceOnce(input: string, before: string, after: string) {
  if (input.split(before).length !== 2)
    throw new Error(`Expected exactly one Engine fixture match: ${before}`);
  return input.replace(before, after);
}

const versionNumber = (version: string) => {
  const [major, minor, patch] = version.split(".").map(Number);
  return (
    (major as number) * 1000000 + (minor as number) * 1000 + (patch as number)
  );
};

/**
 * Builds an Engine sidecar that differs from the pinned one: `stale` reports an
 * older version and source id, `other-source-id` the pinned version with one
 * changed source id digit. Both come from the vendored amalgamation.
 */
export async function buildEngine(
  ctx: Context,
  variant: "stale" | "other-source-id",
  output: string,
) {
  const pin = JSON.parse(
    readFileSync(join(ctx.root, "vendor/sqlite/manifest.json"), "utf8"),
  ) as Pin;
  const archive = join(ctx.root, "vendor/sqlite", pin.archive);
  const source = execFileSync(
    "/usr/bin/unzip",
    ["-p", archive, `${pin.archive.slice(0, -4)}/sqlite3.c`],
    { maxBuffer: 64 * 1024 * 1024, timeout: 60000 },
  ).toString();
  const sourceId = `#define SQLITE_SOURCE_ID      "${pin.sourceId}"`;
  let text: string;
  if (variant === "stale") {
    text = replaceOnce(
      source,
      `#define SQLITE_VERSION        "${pin.version}"`,
      `#define SQLITE_VERSION        "${staleVersion}"`,
    );
    text = replaceOnce(
      text,
      `#define SQLITE_VERSION_NUMBER ${versionNumber(pin.version)}`,
      `#define SQLITE_VERSION_NUMBER ${versionNumber(staleVersion)}`,
    );
    text = replaceOnce(
      text,
      sourceId,
      `#define SQLITE_SOURCE_ID      "${staleSourceId}"`,
    );
  } else {
    const changed = `${pin.sourceId.slice(0, -1)}${pin.sourceId.endsWith("0") ? "1" : "0"}`;
    text = replaceOnce(
      source,
      sourceId,
      `#define SQLITE_SOURCE_ID      "${changed}"`,
    );
  }
  const directory = join(ctx.packaged, "engine");
  mkdirSync(directory, { recursive: true });
  const c = join(directory, `${variant}.c`);
  writeFileSync(c, text, { mode: 0o600 });
  const ended = await runGroup(
    "/usr/bin/clang",
    [
      "-std=gnu11",
      "-O2",
      "-DSQLITE_THREADSAFE=1",
      "-dynamiclib",
      "-install_name",
      "@loader_path/libtodo-sqlite3.dylib",
      "-o",
      join(directory, output),
      c,
    ],
    {
      cwd: directory,
      env: childEnvironment({}),
      log: join(ctx.logs, `engine-${variant}.log`),
      timeoutMs: 300000,
    },
  );
  return ended.code === 0 && !ended.timedOut;
}

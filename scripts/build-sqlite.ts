import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import sqlite from "../vendor/sqlite/manifest.json";

const output = process.argv[2];
if (!output) throw new Error("Usage: build-sqlite.ts <dylib-output>");
const destination = resolve(output);
const archive = join(import.meta.dirname, "../vendor/sqlite", sqlite.archive);
const sha3 = (bytes: Uint8Array) =>
  createHash("sha3-256").update(bytes).digest("hex");

if (sha3(readFileSync(archive)) !== sqlite.archiveSha3) {
  throw new Error(`SQLite archive SHA3-256 mismatch: ${sqlite.archive}`);
}
const source = execFileSync(
  "/usr/bin/unzip",
  ["-p", archive, `${sqlite.archive.slice(0, -4)}/sqlite3.c`],
  { maxBuffer: 32 * 1024 * 1024 },
);
if (sha3(source) !== sqlite.amalgamationSha3) {
  throw new Error("SQLite amalgamation SHA3-256 mismatch");
}

mkdirSync(dirname(destination), { recursive: true });
const temporary = mkdtempSync(join(tmpdir(), "todo-sqlite-"));
try {
  writeFileSync(join(temporary, "sqlite3.c"), source);
  const library = basename(destination);
  execFileSync(
    "/usr/bin/clang",
    [
      "-std=gnu11",
      "-O2",
      "-DSQLITE_THREADSAFE=1",
      "-dynamiclib",
      "-install_name",
      `@loader_path/${library}`,
      "-o",
      library,
      "sqlite3.c",
    ],
    { cwd: temporary, stdio: "inherit" },
  );
  renameSync(join(temporary, library), destination);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}

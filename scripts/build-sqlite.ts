import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import sqlite from "../vendor/sqlite/manifest.json";
import { createScratchDirectory } from "./scratch-directory.ts";

function sidecarNameFor(platform: NodeJS.Platform): string {
  if (platform === "darwin") return "libtodo-sqlite3.dylib";
  if (platform === "win32") return "libtodo-sqlite3.dll";
  return "libtodo-sqlite3.so";
}

function resolveDestination(argv: readonly string[]): string {
  const [first, second] = argv;
  if (first === "--dir") {
    if (!second) throw new Error("Usage: build-sqlite.ts --dir <output-dir>");
    return resolve(join(second, sidecarNameFor(process.platform)));
  }
  if (!first) {
    throw new Error(
      "Usage: build-sqlite.ts <sidecar-output> | --dir <output-dir>",
    );
  }
  return resolve(first);
}

/** Extracts a single entry from a standard ZIP archive using built-in zlib. */
function extractZipEntry(archiveBytes: Buffer, entryName: string): Buffer {
  const eocdSignature = 0x06054b50;
  let eocdOffset = -1;
  const minOffset = Math.max(0, archiveBytes.length - 65557);
  for (let offset = archiveBytes.length - 22; offset >= minOffset; offset--) {
    if (archiveBytes.readUInt32LE(offset) === eocdSignature) {
      eocdOffset = offset;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid SQLite ZIP archive: missing EOCD record");
  }
  const cdEntries = archiveBytes.readUInt16LE(eocdOffset + 10);
  let cursor = archiveBytes.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < cdEntries; i++) {
    if (archiveBytes.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Invalid SQLite ZIP archive: corrupt central directory");
    }
    const method = archiveBytes.readUInt16LE(cursor + 10);
    const compressedSize = archiveBytes.readUInt32LE(cursor + 20);
    const nameLen = archiveBytes.readUInt16LE(cursor + 28);
    const extraLen = archiveBytes.readUInt16LE(cursor + 30);
    const commentLen = archiveBytes.readUInt16LE(cursor + 32);
    const localHeaderOffset = archiveBytes.readUInt32LE(cursor + 42);
    const name = archiveBytes.toString(
      "utf8",
      cursor + 46,
      cursor + 46 + nameLen,
    );
    cursor += 46 + nameLen + extraLen + commentLen;

    if (name !== entryName) continue;
    if (archiveBytes.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error("Invalid SQLite ZIP archive: corrupt local header");
    }
    const localNameLen = archiveBytes.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = archiveBytes.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressed = archiveBytes.subarray(
      dataStart,
      dataStart + compressedSize,
    );
    if (method === 0) return Buffer.from(compressed);
    if (method === 8) return inflateRawSync(compressed);
    throw new Error(`Unsupported ZIP compression method ${method}`);
  }
  throw new Error(`SQLite ZIP archive missing entry: ${entryName}`);
}

function compileCommand(
  platform: NodeJS.Platform,
  library: string,
): { readonly compiler: string; readonly args: readonly string[] } {
  if (platform === "darwin") {
    return {
      compiler: "/usr/bin/clang",
      args: [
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
    };
  }
  if (platform === "win32") {
    return {
      compiler: "clang",
      args: [
        "-std=gnu11",
        "-O2",
        "-shared",
        "-DSQLITE_THREADSAFE=1",
        "-DSQLITE_API=__declspec(dllexport)",
        "-o",
        library,
        "sqlite3.c",
      ],
    };
  }
  return {
    compiler: "cc",
    args: [
      "-std=gnu11",
      "-O2",
      "-fPIC",
      "-shared",
      "-DSQLITE_THREADSAFE=1",
      "-o",
      library,
      "sqlite3.c",
      "-lpthread",
      "-ldl",
      "-lm",
    ],
  };
}

const destination = resolveDestination(process.argv.slice(2));
const archive = join(import.meta.dirname, "../vendor/sqlite", sqlite.archive);
const sha3 = (bytes: Uint8Array) =>
  createHash("sha3-256").update(bytes).digest("hex");

const archiveBytes = readFileSync(archive);
if (sha3(archiveBytes) !== sqlite.archiveSha3) {
  throw new Error(`SQLite archive SHA3-256 mismatch: ${sqlite.archive}`);
}
const source = extractZipEntry(
  archiveBytes,
  `${sqlite.archive.slice(0, -4)}/sqlite3.c`,
);
if (sha3(source) !== sqlite.amalgamationSha3) {
  throw new Error("SQLite amalgamation SHA3-256 mismatch");
}

mkdirSync(dirname(destination), { recursive: true });
const temporary = createScratchDirectory("todo-sqlite-");
try {
  writeFileSync(join(temporary.path, "sqlite3.c"), source);
  const library = basename(destination);
  const { compiler, args } = compileCommand(process.platform, library);
  execFileSync(compiler, [...args], { cwd: temporary.path, stdio: "inherit" });
  renameSync(join(temporary.path, library), destination);
} finally {
  temporary.remove();
}

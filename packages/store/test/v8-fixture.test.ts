import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import sqlite from "../../../vendor/sqlite/manifest.json";

// The committed schema-8 database that the packaged Snapshot test migrates. It
// was written by M6-2's server (ec91035d) and must stay exactly that.
const fixtures = join(import.meta.dirname, "fixtures");
const database = join(fixtures, "v8-store/todo.db");
const provenance = JSON.parse(
  readFileSync(join(fixtures, "v8-store.provenance.json"), "utf8"),
) as {
  userVersion: number;
  totalBytes: number;
  files: Record<string, { bytes: number; sha256: string }>;
};

describe("committed schema-8 Store fixture", () => {
  it("is the closed file its provenance records, at user_version 8", () => {
    const bytes = readFileSync(database);
    expect(bytes.subarray(0, 16).toString("latin1")).toBe("SQLite format 3\0");
    // user_version is the big-endian integer at byte 60, the application id at 68.
    expect(bytes.readUInt32BE(60)).toBe(8);
    expect(bytes.readUInt32BE(68)).toBe(0x544f444f);
    expect(provenance.userVersion).toBe(8);
    expect(provenance.files["todo.db"]).toEqual({
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    const total = Object.values(provenance.files).reduce(
      (sum, { bytes: size }) => sum + size,
      0,
    );
    expect(total).toBe(provenance.totalBytes);
  });

  it("opens as schema 8 through the pinned Engine, with its tables and row counts, before any migration", () => {
    const scratch = createScratchDirectory("v8-fixture-");
    try {
      const library = join(scratch.path, "libtodo-sqlite3.dylib");
      execFileSync(
        process.execPath,
        [
          join(import.meta.dirname, "../../../scripts/build-sqlite.ts"),
          library,
        ],
        { stdio: "pipe", timeout: 120_000 },
      );
      const copy = join(scratch.path, "todo.db");
      cpSync(database, copy);
      const out = execFileSync(
        process.execPath,
        [join(fixtures, "v8-store-probe.ts"), library, copy],
        { encoding: "utf8", timeout: 60_000 },
      );
      expect(JSON.parse(out.trim().split("\n").at(-1) ?? "{}")).toEqual({
        engine: { version: sqlite.version, sourceId: sqlite.sourceId },
        userVersion: 8,
        integrity: "ok",
        counts: {
          credentials: 1,
          op_log: 5,
          owner: 1,
          profiles: 1,
          projects: 0,
          series: 0,
          store_state: 1,
          tags: 0,
          task_dependencies: 0,
          task_history: 3,
          tasks: 3,
        },
      });
    } finally {
      scratch.remove();
    }
  }, 180_000);
});

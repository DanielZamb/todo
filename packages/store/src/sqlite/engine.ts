import { Database } from "bun:sqlite";
import { realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { Schema } from "effect";
import sqlite from "../../../../vendor/sqlite/manifest.json";
import { EngineIdentity, requireEngineIdentity } from "./engine-identity.ts";

let verifiedEngine: Readonly<EngineIdentity> | undefined;

/** The Engine's file name: it must sit in the same folder as the server binary. */
export const engineSidecarName = "libtodo-sqlite3.dylib";

/**
 * Resolves the canonical directory holding `execPath` so symlinked binaries still
 * find sibling artifacts beside the real executable, falling back safely if missing.
 */
export function resolveExecutableDir(execPath: string): string {
  try {
    return dirname(realpathSync(execPath));
  } catch {
    return dirname(execPath);
  }
}

/** Returns the expected path to `libtodo-sqlite3.dylib` beside the resolved `execPath`. */
export function engineSidecarPath(execPath: string): string {
  return join(resolveExecutableDir(execPath), engineSidecarName);
}

export function loadPackagedEngine(): Readonly<EngineIdentity> {
  if (verifiedEngine) return verifiedEngine;
  const path = engineSidecarPath(process.execPath);
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(
      `SQLite Engine sidecar must be a file beside the server: ${path}`,
    );
  }
  if (!Database.setCustomSQLite(path)) {
    throw new Error(`Could not select SQLite Engine sidecar: ${path}`);
  }

  const probe = new Database(":memory:");
  let identity: EngineIdentity;
  try {
    const row = probe
      .query(
        "SELECT sqlite_version() AS version, sqlite_source_id() AS sourceId",
      )
      .get();
    identity = requireEngineIdentity(
      Schema.decodeUnknownSync(EngineIdentity)(row),
      sqlite,
    );
  } finally {
    probe.close();
  }
  verifiedEngine = Object.freeze(identity);
  return verifiedEngine;
}

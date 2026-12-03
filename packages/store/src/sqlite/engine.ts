import { Database } from "bun:sqlite";
import { realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { Schema } from "effect";
import sqlite from "../../../../vendor/sqlite/manifest.json";
import { EngineIdentity, requireEngineIdentity } from "./engine-identity.ts";

let verifiedEngine: Readonly<EngineIdentity> | undefined;

/** Returns the OS-appropriate SQLite Engine sidecar file name. */
export function engineSidecarNameFor(
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === "darwin") return "libtodo-sqlite3.dylib";
  if (platform === "win32") return "libtodo-sqlite3.dll";
  return "libtodo-sqlite3.so";
}

/** The Engine's file name: it must sit in the same folder as the server binary. */
export const engineSidecarName = engineSidecarNameFor(process.platform);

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

/** Returns the expected path to the SQLite sidecar beside the resolved `execPath`. */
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
  const customLoaded = Database.setCustomSQLite(path);
  // On macOS, Bun dynamically loads Apple's older SQLite unless setCustomSQLite succeeds.
  // On Windows/Linux, Bun statically links SQLite and setCustomSQLite may return false;
  // we still unconditionally verify sqlite_version() and sqlite_source_id() against the manifest below.
  if (!customLoaded && process.platform === "darwin") {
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

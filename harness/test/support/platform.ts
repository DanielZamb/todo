import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const windows = process.platform === "win32";

/** `ps`, `lsof`, `/bin/sh`, `sandbox-exec` and process groups, which the harness runs candidate 15 with. Windows has none. */
export const hasPosixTools = !windows;

function probe() {
  if (!windows) return true;
  const root = mkdtempSync(join(tmpdir(), "todo-link-probe-"));
  try {
    symlinkSync("nowhere", join(root, "link"), "file");
    return true;
  } catch {
    return false;
  } finally {
    rmSync(root, { recursive: true });
  }
}

/** False on Windows without Developer Mode: the account cannot make a symbolic link. */
export const canLink = probe();

/** `getconf DARWIN_USER_TEMP_DIR`, how remove-scratch.sh finds the user's temp folder. Elsewhere it accepts `.scratch` only. */
export const hasDarwinTemp = process.platform === "darwin";

/** The sandbox that refuses the reserved ports, macOS only. Without it the port guard's own probe could bind them. */
export const hasSandbox = process.platform === "darwin";

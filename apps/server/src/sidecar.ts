import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  fsyncSync,
  openSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { replaceFile } from "@todo/private-files";

// Small private files beside the exact database. The caller holds its owner lock for its whole lifetime.

/** Opens a sidecar for reading without following a link, or returns null when there is none. */
export function openSidecar(path: string) {
  try {
    return openSync(
      path,
      constants.O_RDONLY |
        (constants.O_NOFOLLOW ?? 0) |
        (constants.O_NONBLOCK ?? 0),
    );
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return null;
    throw error;
  }
}

/** Puts a new 0600 file with `content` at `path` in one step. */
export function writeSidecar(path: string, content: Uint8Array | string) {
  const staged = `${path}.${randomBytes(12).toString("hex")}`;
  const output = openSync(staged, "wx", 0o600);
  try {
    try {
      writeFileSync(output, content);
      fsyncSync(output);
    } finally {
      closeSync(output);
    }
    replaceFile(staged, path);
  } catch (error) {
    unlinkSync(staged);
    throw error;
  }
}

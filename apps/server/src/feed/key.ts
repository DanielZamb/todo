import { createSecretKey, randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";

const keyBytes = 32;

/** The caller holds the exact database's owner lock for its whole lifetime. */
export function loadCursorKey(database: string) {
  const path = `${database}.cursor-key`;
  let fd: number;
  try {
    fd = openSync(
      path,
      constants.O_RDONLY |
        (constants.O_NOFOLLOW ?? 0) |
        (constants.O_NONBLOCK ?? 0),
    );
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
      throw error;
    const key = randomBytes(keyBytes);
    const staged = `${path}.${randomBytes(12).toString("hex")}`;
    const output = openSync(staged, "wx", 0o600);
    try {
      try {
        writeFileSync(output, key);
        fsyncSync(output);
      } finally {
        closeSync(output);
      }
      renameSync(staged, path);
    } catch (error) {
      unlinkSync(staged);
      throw error;
    }
    return createSecretKey(key);
  }
  try {
    const stat = fstatSync(fd);
    const isPosix = process.platform !== "win32";
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      (isPosix &&
        (stat.uid !== process.getuid?.() || (stat.mode & 0o7777) !== 0o600)) ||
      stat.size !== keyBytes
    )
      throw new Error("Expected a private 32-byte Cursor key");
    const key = readFileSync(fd);
    if (key.length !== keyBytes) throw new Error("Invalid Cursor key size");
    return createSecretKey(key);
  } finally {
    closeSync(fd);
  }
}

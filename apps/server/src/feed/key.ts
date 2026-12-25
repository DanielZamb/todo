import { createSecretKey, randomBytes } from "node:crypto";
import { closeSync, fstatSync, readFileSync } from "node:fs";
import { hasPrivateMode } from "@todo/private-files";
import { openSidecar, writeSidecar } from "../sidecar.ts";

const keyBytes = 32;

/** The caller holds the exact database's owner lock for its whole lifetime. */
export function loadCursorKey(database: string) {
  const path = `${database}.cursor-key`;
  const fd = openSidecar(path);
  if (fd === null) {
    const key = randomBytes(keyBytes);
    writeSidecar(path, key);
    return createSecretKey(key);
  }
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      !hasPrivateMode(path, stat, 0o600) ||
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

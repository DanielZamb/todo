import {
  chmodSync,
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import {
  createPrivateDirectory,
  isPrivatePath,
  setPrivate,
} from "./windows.ts";

// The one place that says what "private" means (ADR-0031). On macOS and Linux it is the uid and the mode bits, as
// before. On Windows both are constants (0 and 0666), so it is the access list.

export { replaceFile } from "./replace.ts";
export { tryLock } from "./windows.ts";

export const onWindows = process.platform === "win32";

interface Owned {
  readonly uid: number | bigint;
  readonly mode: number | bigint;
}

/** Whether this account owns `path` and its mode is exactly `mode` (`0o600`, `0o700`). */
export function hasPrivateMode(path: string, stat: Owned, mode: number) {
  if (onWindows) return isPrivatePath(path);
  return (
    Number(stat.uid) === process.getuid?.() &&
    (Number(stat.mode) & 0o7777) === mode
  );
}

/** Whether this account owns `path` and no one else has any of the `denied` mode bits. */
export function deniesOthers(path: string, stat: Owned, denied: number) {
  if (onWindows) return isPrivatePath(path);
  return (
    Number(stat.uid) === process.getuid?.() &&
    (Number(stat.mode) & denied) === 0
  );
}

const present = (path: string) =>
  lstatSync(path, { throwIfNoEntry: false }) !== undefined;

/** `mkdir` with mode 0700. With `recursive`, missing parents are private too and an existing folder is left as it is. */
export function makePrivateDirectory(
  path: string,
  { recursive = false }: { readonly recursive?: boolean } = {},
) {
  if (!onWindows) {
    mkdirSync(path, { mode: 0o700, recursive });
    return;
  }
  if (!recursive) {
    createPrivateDirectory(path);
    return;
  }
  const missing: string[] = [];
  let at = resolve(path);
  while (!present(at) && dirname(at) !== at) {
    missing.push(at);
    at = dirname(at);
  }
  for (const folder of missing.reverse())
    try {
      createPrivateDirectory(folder);
    } catch (error) {
      if (!hasCode(error, "EEXIST")) throw error;
    }
  // A file in the way is the same refusal as mkdir's.
  if (!missing.length) mkdirSync(path, { recursive });
}

/** `chmod 0600`: for a file that may sit in a folder others can read. */
export function makePrivateFile(path: string) {
  if (onWindows) setPrivate(path, false);
  else chmodSync(path, 0o600);
}

const hasCode = (error: unknown, ...codes: string[]) =>
  error instanceof Error &&
  "code" in error &&
  typeof error.code === "string" &&
  codes.includes(error.code);

/** `chmod 0700` of an existing folder. On Windows its files stop granting what they inherited from it. */
export function makeDirectoryPrivate(path: string) {
  if (onWindows) setPrivate(path, true);
  else chmodSync(path, 0o700);
}

/**
 * Flushes a file's bytes, or makes a rename or unlink in a folder durable. Windows refuses to flush a handle that
 * cannot write, and has no flush for a folder: NTFS journals its entries itself.
 */
export function syncFile(path: string) {
  if (onWindows && lstatSync(path).isDirectory()) return;
  const fd = openSync(path, onWindows ? "r+" : "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

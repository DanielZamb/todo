import {
  closeSync,
  constants,
  lstatSync,
  openSync,
  realpathSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  hasPrivateMode,
  makePrivateDirectory,
  onWindows,
} from "@todo/private-files";

export function privateFile(path: string) {
  const entry = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (
    entry &&
    (!entry.isFile() ||
      entry.nlink !== 1n ||
      !hasPrivateMode(path, entry, 0o600))
  ) {
    throw new Error(`Expected a single-link regular 0600 file: ${path}`);
  }
  return entry;
}

const windowsHint = onWindows
  ? ". Its Windows access list lets another account in; remove every grant except yours, SYSTEM and Administrators."
  : "";

export function privatePath(path: string, createDirectory = false) {
  const absolute = resolve(path);
  const name = basename(absolute);
  if (
    !path ||
    path === ":memory:" ||
    /(?:-wal|-shm|-journal|\.owner|\.cursor-key|\.host-id|\.credentials)$/i.test(
      name,
    )
  ) {
    throw new Error("Expected a regular database or Snapshot path");
  }
  const parent = dirname(absolute);
  if (createDirectory) makePrivateDirectory(parent, { recursive: true });
  const directory = realpathSync(parent);
  const entry = lstatSync(directory);
  if (!entry.isDirectory()) {
    throw new Error(`Expected a private 0700 directory: ${directory}`);
  }
  if (!hasPrivateMode(directory, entry, 0o700)) {
    throw new Error(
      `Expected a private 0700 directory: ${directory}${windowsHint}`,
      {
        cause: Object.assign(new Error("Directory permissions refused"), {
          code: "EACCES",
        }),
      },
    );
  }
  return join(directory, name);
}

export function createPrivateFile(path: string) {
  const fd = openSync(
    path,
    constants.O_CREAT |
      constants.O_EXCL |
      (constants.O_NOFOLLOW ?? 0) |
      constants.O_RDWR,
    0o600,
  );
  closeSync(fd);
}

export function ensurePrivateFile(path: string) {
  // Another owner can create the file between the check and the exclusive open.
  if (!privateFile(path)) {
    try {
      createPrivateFile(path);
    } catch (error) {
      if (
        !(error instanceof Error && "code" in error && error.code === "EEXIST")
      )
        throw error;
    }
  }
  const identity = privateFile(path);
  if (!identity) throw new Error(`File disappeared during open: ${path}`);
  return () => {
    const current = privateFile(path);
    if (current?.dev !== identity.dev || current.ino !== identity.ino) {
      throw new Error(`Database path changed while owned: ${path}`);
    }
  };
}

export function checkSidecars(path: string) {
  for (const suffix of ["-wal", "-shm", "-journal"]) privateFile(path + suffix);
}

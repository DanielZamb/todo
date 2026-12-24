import { dlopen } from "bun:ffi";
import { closeSync, constants, openSync } from "node:fs";
import { join } from "node:path";
import { onWindows, tryLock } from "@todo/private-files";
import { CliFailure } from "./output.ts";

const LOCK_EX = 2;
const LOCK_NB = 4;
const openSystemLibrary = () =>
  dlopen(
    process.platform === "darwin" ? "/usr/lib/libSystem.B.dylib" : "libc.so.6",
    {
      flock: { args: ["i32", "i32"], returns: "i32" },
    },
  );
let system: ReturnType<typeof openSystemLibrary> | undefined;

const busy = () =>
  new CliFailure(
    1,
    "runtime_error",
    "The Session directory is busy. Retry the command.",
  );

/** Windows cannot lock a folder, so the lock is on a file in it. The file stays: Windows drops a dead process's lock itself. */
function withWindowsLockFile<T>(directory: string, mutate: () => T): T {
  const path = join(directory, ".session.lock");
  const deadline = performance.now() + 3000;
  let release = tryLock(path);
  while (!release) {
    if (performance.now() >= deadline) throw busy();
    Bun.sleepSync(10);
    release = tryLock(path);
  }
  try {
    return mutate();
  } finally {
    release();
  }
}

export function withSessionFileLock<T>(directory: string, mutate: () => T): T {
  if (onWindows) return withWindowsLockFile(directory, mutate);
  system ??= openSystemLibrary();
  const { flock } = system.symbols;
  // The credential directory stays in place when login replaces a Session file.
  const descriptor = openSync(
    directory,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    const deadline = performance.now() + 3000;
    while (flock(descriptor, LOCK_EX | LOCK_NB) !== 0) {
      if (performance.now() >= deadline) throw busy();
      Bun.sleepSync(10);
    }
    return mutate();
  } finally {
    closeSync(descriptor);
  }
}

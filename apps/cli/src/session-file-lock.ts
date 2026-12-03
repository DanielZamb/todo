import { dlopen } from "bun:ffi";
import { closeSync, constants, openSync, unlinkSync } from "node:fs";
import { join } from "node:path";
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

function withWindowsLockFile<T>(directory: string, mutate: () => T): T {
  const lockPath = join(directory, ".session.lock");
  const deadline = performance.now() + 3000;
  let fd: number | undefined;
  while (fd === undefined) {
    try {
      fd = openSync(lockPath, "wx", 0o600);
    } catch (error) {
      if (
        !(error instanceof Error && "code" in error && error.code === "EEXIST")
      ) {
        throw error;
      }
      if (performance.now() >= deadline) {
        throw new CliFailure(
          1,
          "runtime_error",
          "The Session directory is busy. Retry the command.",
        );
      }
      Bun.sleepSync(10);
    }
  }
  try {
    return mutate();
  } finally {
    try {
      closeSync(fd);
    } finally {
      try {
        unlinkSync(lockPath);
      } catch {
        // ignore cleanup failures
      }
    }
  }
}

export function withSessionFileLock<T>(directory: string, mutate: () => T): T {
  if (process.platform === "win32") {
    return withWindowsLockFile(directory, mutate);
  }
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
      if (performance.now() >= deadline)
        throw new CliFailure(
          1,
          "runtime_error",
          "The Session directory is busy. Retry the command.",
        );
      Bun.sleepSync(10);
    }
    return mutate();
  } finally {
    closeSync(descriptor);
  }
}

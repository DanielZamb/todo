import { dlopen } from "bun:ffi";
import { closeSync, constants, openSync } from "node:fs";
import { CliFailure } from "./output.ts";

const LOCK_EX = 2;
const LOCK_NB = 4;
const openSystemLibrary = () =>
  dlopen("/usr/lib/libSystem.B.dylib", {
    flock: { args: ["i32", "i32"], returns: "i32" },
  });
let system: ReturnType<typeof openSystemLibrary> | undefined;

export function withSessionFileLock<T>(directory: string, mutate: () => T): T {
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

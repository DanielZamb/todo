import { renameSync } from "node:fs";

// Apart from the rest because Electron's main process is Node, which cannot load the Bun FFI in `windows.ts`.

const hasCode = (error: unknown, ...codes: string[]) =>
  error instanceof Error &&
  "code" in error &&
  codes.includes(String(error.code));

const pause = new Int32Array(new SharedArrayBuffer(4));

/**
 * `rename` over an existing file. On Windows it is refused while any process has the target open without sharing, as a
 * virus scanner or indexer does for a moment after a write, so it is tried again for up to about half a second.
 */
export function replaceFile(from: string, to: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      if (
        process.platform !== "win32" ||
        attempt >= 9 ||
        !hasCode(error, "EPERM", "EACCES", "EBUSY")
      )
        throw error;
      Atomics.wait(pause, 0, 0, 10 * (attempt + 1));
    }
  }
}

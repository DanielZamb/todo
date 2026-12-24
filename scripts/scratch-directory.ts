import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { makeDirectoryPrivate } from "../packages/private-files/src/index.ts";

export function createScratchDirectory(prefix: string) {
  const temp =
    process.platform === "darwin"
      ? execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
          encoding: "utf8",
        }).trimEnd()
      : tmpdir();
  const root = realpathSync(temp);
  const path = mkdtempSync(join(root, prefix));
  // mkdtemp is 0700 on macOS and Linux; on Windows the folder inherits whatever the temp folder grants.
  if (process.platform === "win32") makeDirectoryPrivate(path);
  return {
    path,
    remove() {
      if (process.platform === "darwin") {
        execFileSync(
          "/bin/sh",
          [join(import.meta.dirname, "remove-scratch.sh"), path, prefix],
          { stdio: "inherit" },
        );
        return;
      }
      const target = resolve(path);
      if (
        !target.startsWith(root) ||
        target === root ||
        !basename(target).startsWith(prefix)
      ) {
        throw new Error(
          `Refusing to remove unexpected scratch path: ${target}`,
        );
      }
      // A child that has just exited can hold a file for a moment on Windows.
      rmSync(target, { recursive: true, force: true, maxRetries: 10 });
    },
  };
}

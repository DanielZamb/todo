import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

export function createScratchDirectory(prefix: string) {
  const temp =
    process.platform === "darwin"
      ? execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
          encoding: "utf8",
        }).trimEnd()
      : tmpdir();
  const root = realpathSync(temp);
  const path = mkdtempSync(join(root, prefix));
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
      rmSync(target, { recursive: true, force: true });
    },
  };
}

import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { join } from "node:path";

export function createScratchDirectory(prefix: string) {
  const temp = execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
    encoding: "utf8",
  }).trimEnd();
  const path = mkdtempSync(join(realpathSync(temp), prefix));
  return {
    path,
    remove() {
      execFileSync(
        "/bin/sh",
        [join(import.meta.dirname, "remove-scratch.sh"), path, prefix],
        { stdio: "inherit" },
      );
    },
  };
}

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { sweepStagedCopies } from "../src/snapshots/files.ts";

// P3 128d243b: what a process says about the strays it cannot remove is
// bounded. This file is the only one that fills the bound, and the bound is
// per process, so it has a test file of its own.
const limit = 1000;
const strayName = (index: number) =>
  `${index.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000.sqlite.tmp`;
const warning = (name: string) =>
  `todo-store: warning: could not remove stray ${name} from the snapshots folder (ERR_FS_EISDIR); it stays and the next open tries again\n`;
const saturated = `todo-store: warning: more than ${limit} strays could not be removed; no more are recorded in this process\n`;

function recording<A>(body: () => A) {
  const stderr: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderr.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    return { value: body(), stderr };
  } finally {
    process.stderr.write = write;
  }
}

describe("the record of strays that cannot be removed", () => {
  it("holds at most 1000 names per process, says so once, and never says a stray twice", () => {
    const scratch = createScratchDirectory("p3-limit-");
    try {
      const folder = join(scratch.path, "snapshots");
      mkdirSync(folder, { mode: 0o700 });
      // Directories cannot be removed by rmSync without recursive.
      for (let index = 0; index < limit + 2; index++)
        mkdirSync(join(folder, strayName(index)));

      const first = recording(() => sweepStagedCopies(folder));
      expect(first.value).toEqual([]);
      expect(first.stderr).toHaveLength(limit + 1);
      expect(first.stderr[0]).toBe(warning(strayName(0)));
      expect(first.stderr[limit - 1]).toBe(warning(strayName(limit - 1)));
      expect(first.stderr[limit]).toBe(saturated);

      // The first 1000 are known, the last two are past the bound and the
      // bound was said already.
      const second = recording(() => sweepStagedCopies(folder));
      expect(second.stderr).toEqual([]);

      // A stray that appears now is past the bound too.
      mkdirSync(join(folder, strayName(limit + 2)));
      const third = recording(() => sweepStagedCopies(folder));
      expect(third.stderr).toEqual([]);
    } finally {
      scratch.remove();
    }
  });
});

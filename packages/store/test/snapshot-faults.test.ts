import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import {
  closeFolderToOthers,
  openToOthers,
} from "../../../scripts/test-files.ts";
import { privatePath } from "../src/sqlite/paths.ts";

function captureError(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("Expected function to throw");
}

describe("privatePath fault classification", () => {
  it("attaches an EACCES cause when an existing directory fails 0700 checks", () => {
    const scratch = createScratchDirectory("p3-snapshot-faults-dir-");
    const snapshots = join(scratch.path, "snapshots");
    mkdirSync(snapshots, { mode: 0o700 });
    openToOthers(snapshots, 0o500);
    try {
      const error = captureError(() =>
        privatePath(join(snapshots, "copy.sqlite")),
      );
      expect(error).toBeInstanceOf(Error);
      const typed = error as Error & { cause?: { code?: unknown } };
      expect(typed.message).toContain("Expected a private 0700 directory:");
      expect(typed.cause).toBeInstanceOf(Error);
      expect(typed.cause?.code).toBe("EACCES");
    } finally {
      closeFolderToOthers(snapshots);
      scratch.remove();
    }
  });

  it("leaves non-directory parents, :memory:, empty paths, and sidecar suffixes without a storage cause", () => {
    const scratch = createScratchDirectory("p3-snapshot-faults-plain-");
    try {
      const regularFile = join(scratch.path, "not-a-dir");
      writeFileSync(regularFile, "x", { mode: 0o600 });

      for (const bad of [
        "",
        ":memory:",
        join(scratch.path, "todo.db-wal"),
        join(scratch.path, "todo.db-shm"),
        join(scratch.path, "todo.db-journal"),
        join(scratch.path, "todo.db.owner"),
        join(scratch.path, "todo.db.cursor-key"),
        join(scratch.path, "todo.db.host-id"),
        join(scratch.path, "todo.db.credentials"),
      ]) {
        const error = captureError(() => privatePath(bad)) as Error & {
          cause?: unknown;
        };
        expect(error).toBeInstanceOf(Error);
        expect(error.cause).toBeUndefined();
      }

      const nonDir = captureError(() =>
        privatePath(join(regularFile, "copy.sqlite")),
      ) as Error & { cause?: unknown };
      expect(nonDir).toBeInstanceOf(Error);
      expect(nonDir.message).toContain("Expected a private 0700 directory:");
      expect(nonDir.cause).toBeUndefined();
    } finally {
      scratch.remove();
    }
  });
});

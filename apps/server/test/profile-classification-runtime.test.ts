import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_PROFILE_CLASSIFICATION_FIXTURE;

it.skipIf(!binary)(
  "classifies Profiles on the packaged Store and rebuilds the tombstone index",
  () => {
    if (!binary) throw new Error("Expected compiled Profile fixture");
    const scratch = createScratchDirectory("p7-");
    try {
      const result = spawnSync(binary, [join(scratch.path, "db")], {
        encoding: "utf8",
        env: {
          ...process.env,
          HOME: scratch.path,
          USERPROFILE: scratch.path,
          TMPDIR: scratch.path,
        },
        timeout: 50_000,
      });
      expect(result.signal).toBeNull();
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        engine: "3.54.1",
        tombstone: 6,
      });
    } finally {
      scratch.remove();
    }
  },
);

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const instrumented = process.env.TODO_RESTORE_FENCE_FIXTURE;
const normal = process.env.TODO_HTTP_TEST_SERVER;
const marker = "m64-test-only-http-delete-admission-latch";

it.skipIf(!instrumented || !normal)(
  "returns the plain stale_generation 422 to a DELETE that a real Restore overtakes, and the restored Task survives",
  { timeout: 25_000 },
  () => {
    if (!instrumented || !normal)
      throw new Error("Expected fixture and normal product binaries");
    const home = createScratchDirectory("m64-fence-");
    try {
      // The latch exists in the test fixture only.
      const artifact = readFileSync(normal);
      for (const absent of [
        marker,
        "TODO_RESTORE_FENCE_FIXTURE",
        "restore-fence-runtime",
        "heldId",
      ])
        expect(artifact.includes(absent), absent).toBe(false);
      const observed = spawnSync(instrumented, [home.path], {
        cwd: home.path,
        env: {
          HOME: home.path,
          USERPROFILE: home.path,
          TMPDIR: home.path,
          PATH: process.env.PATH,
        },
        timeout: 18_000,
        encoding: "utf8",
      });
      expect(observed.error).toBeUndefined();
      expect(observed.signal).toBeNull();
      expect(observed.status, observed.stderr).toBe(0);
      expect(observed.stdout).toContain(marker);
      expect(observed.stdout).toContain(
        '"earlierDeleteStatus":422,"oldGeneration":1',
      );
      process.stdout.write(observed.stdout);
    } finally {
      home.remove();
    }
  },
);

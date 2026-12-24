import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const instrumented = process.env.TODO_TRANSFER_FENCE_FIXTURE;
const normal = process.env.TODO_HTTP_TEST_SERVER;
const marker = "m63-test-only-http-delete-admission-latch";

it.skipIf(!instrumented || !normal)(
  "proves real authorized transfer Patches and a stale DELETE across Purge using the test-only admission latch",
  { timeout: 25_000 },
  () => {
    if (!instrumented || !normal)
      throw new Error("Expected fixture and normal product binaries");
    const home = createScratchDirectory("m63-fence-");
    try {
      const artifact = readFileSync(normal);
      expect(artifact.includes(marker)).toBe(false);
      expect(artifact.includes("TODO_TRANSFER_FENCE_FIXTURE")).toBe(false);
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

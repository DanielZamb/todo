import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_FEED_ROUTE_FIXTURE;
const cases = {
  replay: {
    case: "replay",
    lostWake: true,
    zone: "Etc/GMT+1",
    graph: "fresh-equal",
  },
  boundaries: { case: "boundaries", gone: "scope_changed", revoked: "EOF" },
  fences: {
    case: "fences",
    expired: "EOF",
    revokedAtEncoding: true,
    disconnected: true,
    fifo: 64,
    shutdownWaiters: 0,
  },
};

for (const [mode, expected] of Object.entries(cases)) {
  it.skipIf(!binary)(
    `uses the packaged Store and actual HttpApi routes for ${mode}`,
    { timeout: 60_000 },
    () => {
      if (!binary) throw new Error("Expected a packaged feed route fixture");
      const scratch = createScratchDirectory("m33-route-");
      try {
        const cwd = join(scratch.path, "run");
        const tmp = join(scratch.path, "tmp");
        mkdirSync(cwd, { mode: 0o700 });
        mkdirSync(tmp, { mode: 0o700 });
        const result = spawnSync(binary, [scratch.path, mode], {
          cwd,
          encoding: "utf8",
          env: {
            HOME: scratch.path,
            USERPROFILE: scratch.path,
            TMPDIR: tmp,
            PATH: process.env.PATH,
          },
          timeout: 50_000,
        });
        expect(result.signal).toBeNull();
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject(expected);
        process.stdout.write(result.stdout);
      } finally {
        scratch.remove();
      }
    },
  );
}

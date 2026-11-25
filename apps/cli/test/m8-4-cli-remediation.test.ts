import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { serverSpawnEnv } from "../src/server-host.ts";

const cliEntry = join(import.meta.dirname, "../src/main.ts");

it("P2-8: exits cleanly without unhandled EPIPE errors when stdout closes early", () => {
  const result = spawnSync(
    "sh",
    [
      "-c",
      '({ bun --no-install "$1" --help; echo "LEFT_RC=$?" >&2; } | :)',
      "_",
      cliEntry,
    ],
    {
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  expect(result.status).toBe(0);
  expect(result.stderr.trim()).toBe("LEFT_RC=0");
}, 30_000);

it("P3-5: serverSpawnEnv propagates injected HOME without mutating parent env", () => {
  const baseEnv = { ...process.env, HOME: "/tmp/original-home" };
  const merged = serverSpawnEnv(baseEnv, "/tmp/injected-home");
  expect(merged.HOME).toBe("/tmp/injected-home");
  expect(baseEnv.HOME).toBe("/tmp/original-home");
  expect(serverSpawnEnv(baseEnv, undefined)).toBe(baseEnv);
});

import assert from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import {
  boundary,
  openControlLease,
} from "../scripts/electron/control-lease.ts";
import { withCleanup } from "../src/cleanup-error.mjs";
import { proveIsolation, sandboxExec } from "../src/isolation.ts";
import { startGroup, stopGroup, untilAborted } from "../src/process-group.ts";
import { withScratch } from "../src/scratch.ts";

const heldRenderer = `
  const { execFileSync } = require("node:child_process");
  const config = JSON.parse(process.argv[1]);
  const controls = execFileSync(config.command, config.args, { encoding: "utf8", timeout: 12000 });
  console.log(JSON.stringify({
    boundary: process.argv[2], kind: "electron-main-controls", pid: process.pid, controls,
  }));
  process.stdin.resume();
  process.stdin.on("end", () => console.log(JSON.stringify({ kind: "ready" })));
`;

it("releases both control listeners before a held renderer becomes ready", async () => {
  await withScratch("m1-7-held-renderer", async (root, env) => {
    const lease = await openControlLease(root, env);
    const run = async () => {
      const node = Bun.which("node");
      assert.ok(node);
      const fixture = startGroup(
        [
          sandboxExec,
          "-f",
          lease.profile,
          node,
          "-e",
          heldRenderer,
          lease.config,
          boundary,
        ],
        { cwd: root, env, streamStdin: true },
      );
      const observe = async () => {
        const control = await lease.releaseAfter(
          () => fixture.stdout,
          () => fixture.running,
          AbortSignal.timeout(8000),
        );
        expect(control.status).toEqual({ exitCode: 0, signal: null });
        expect(control.stdout).toMatch(
          /outside: future Todo HOME (?:absent|intact) after controls/u,
        );
        const futureHomeIntact = control.stdout.includes(
          "outside: future Todo HOME intact after controls",
        );
        const accessMatches =
          fixture.stdout.match(/future Todo HOME access: EPERM/gu)?.length ?? 0;
        const mkdirMatches =
          fixture.stdout.match(/future Todo HOME mkdir: EPERM/gu)?.length ?? 0;
        if (futureHomeIntact) {
          expect(accessMatches).toBe(2);
          expect(mkdirMatches).toBe(0);
        } else {
          expect(mkdirMatches).toBe(2);
          expect(accessMatches).toBe(0);
        }
        expect(fixture.running).toBe(true);
        expect(fixture.stdout).not.toContain('"kind":"ready"');
        const concurrent: string[] = [];
        await withScratch("m1-7-another-profile", (otherRoot, otherEnv) =>
          proveIsolation(otherRoot, otherEnv, (result) =>
            concurrent.push(result),
          ),
        );
        expect(concurrent).toEqual([
          "outside: owned reserved listener connected\ndirect: reserved port EPERM, external EPERM, ephemeral connected, protected marker path resolution EPERM\ninherited: all four controls reproduced",
        ]);
        expect(fixture.stdout).not.toContain('"kind":"ready"');
        fixture.stdinStream?.end();
        const ended = await untilAborted(
          AbortSignal.timeout(2000),
          () => fixture.exited,
        );
        expect(ended).toEqual({ exitCode: 0, signal: null });
        expect(fixture.stdout).toContain('"kind":"ready"');
      };
      await withCleanup(observe, async () => {
        const group = await stopGroup(fixture.pgid);
        expect(group).toEqual({ remaining: 0, unreaped: 0 });
      });
    };
    await withCleanup(run, () => lease.close());
  });
}, 15_000);

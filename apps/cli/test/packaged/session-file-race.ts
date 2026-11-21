import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  proveIsolation,
  sandboxExec,
} from "../../../../harness/src/isolation.ts";
import {
  runGroup,
  startGroup,
  stopGroup,
} from "../../../../harness/src/process-group.ts";
import {
  protectScratch,
  withScratch,
} from "../../../../harness/src/scratch.ts";

function group(pgid: number, remaining: number, unreaped: number) {
  assert.equal(remaining + unreaped, 0);
  console.log(JSON.stringify({ pgid, remaining, unreaped }));
}

const mutation = process.argv[2] ?? "none";
assert(["none", "save", "pause-remove"].includes(mutation));
let scratch: string | undefined;
try {
  await withScratch("m42-session-race", async (root, env) => {
    scratch = root;
    const sandbox = await proveIsolation(root, env, console.log, group);
    const childPath = join(import.meta.dirname, "session-file-worker.ts");
    const argv = (database: string, action: string, release: string) =>
      [
        sandboxExec,
        "-f",
        sandbox,
        process.execPath,
        childPath,
        database,
        action,
        release,
        mutation,
      ] as const;
    const run = (database: string, action: string, release: string) =>
      runGroup(argv(database, action, release), {
        cwd: root,
        env,
        timeoutMs: 8_000,
        evidence: group,
      });
    const pending: ReturnType<typeof startGroup>[] = [];
    const launch = (database: string, action: string, release: string) => {
      const child = startGroup(argv(database, action, release), {
        cwd: root,
        env,
      });
      pending.push(child);
      return child;
    };
    async function checkpoint(
      child: ReturnType<typeof startGroup>,
      ...markers: string[]
    ) {
      const timeout = AbortSignal.timeout(5_000);
      while (true) {
        const found = markers.find((marker) => child.stdout.includes(marker));
        if (found) return found;
        assert(child.running, child.stderr);
        await sleep(5, undefined, { signal: timeout });
      }
    }
    async function finished(child: ReturnType<typeof startGroup>) {
      const timeout = AbortSignal.timeout(5_000);
      while (child.running) await sleep(5, undefined, { signal: timeout });
      assert.deepEqual(
        await child.exited,
        { exitCode: 0, signal: null },
        child.stderr,
      );
    }
    const db = join(root, "race.db");
    const release = join(root, "release");
    try {
      assert.equal((await run(db, "seed", release)).exitCode, 0);
      const logout = launch(db, "pause-remove", release);
      await checkpoint(logout, "compared\n");
      const login = launch(db, "save", release);
      const first = await checkpoint(login, "saved\n", "contended\n");
      console.log(
        JSON.stringify({
          schedule: "after compare before unlink",
          first: first.trim(),
        }),
      );
      if (mutation !== "none")
        console.log(logout.stdout.trimEnd(), login.stdout.trimEnd());
      if (first === "saved\n") await finished(login);
      writeFileSync(release, "");
      await finished(logout);
      await finished(login);
      const after = await run(db, "read", release);
      assert.deepEqual(
        [after.exitCode, after.stdout],
        [0, "newer\n"],
        "superseding login survives removal",
      );
      assert.equal(first, "contended\n");

      assert.equal((await run(db, "seed", release)).exitCode, 0);
      assert.equal((await run(db, "save", release)).exitCode, 0);
      assert.equal((await run(db, "remove", release)).exitCode, 0);
      assert.equal((await run(db, "read", release)).stdout, "newer\n");
      console.log(
        JSON.stringify({
          schedule: "replacement before comparison",
          newerSurvived: true,
        }),
      );

      const errorRelease = join(root, "error-release");
      assert.equal((await run(db, "seed", errorRelease)).exitCode, 0);
      const failed = launch(db, "fail-save", errorRelease);
      await checkpoint(failed, "rename-rejected\n");
      const afterError = launch(db, "save", errorRelease);
      const observed = await checkpoint(afterError, "saved\n", "contended\n");
      writeFileSync(errorRelease, "");
      await finished(failed);
      await finished(afterError);
      assert.equal(
        observed,
        "saved\n",
        "rename error released lock before process exit",
      );
      assert.equal((await run(db, "read", errorRelease)).stdout, "newer\n");
      console.log(
        JSON.stringify({
          schedule: "save throws before rename",
          lockReleased: true,
        }),
      );

      const crashRelease = join(root, "never-release");
      assert.equal((await run(db, "seed", crashRelease)).exitCode, 0);
      const crashed = launch(db, "pause-remove", crashRelease);
      await checkpoint(crashed, "compared\n");
      const retry = launch(db, "save", crashRelease);
      assert.equal(
        await checkpoint(retry, "contended\n", "saved\n"),
        "contended\n",
      );
      assert(crashed.pgid);
      process.kill(-crashed.pgid, "SIGKILL");
      assert.deepEqual(await crashed.exited, {
        exitCode: null,
        signal: "SIGKILL",
      });
      await finished(retry);
      assert.equal((await run(db, "read", crashRelease)).stdout, "newer\n");
      console.log(
        JSON.stringify({
          schedule: "lock holder killed before unlink",
          retrySucceeded: true,
        }),
      );
    } finally {
      for (const child of pending)
        await protectScratch(root, () => stopGroup(child.pgid, group));
    }
  });
} finally {
  assert(scratch && !existsSync(scratch));
  console.log(JSON.stringify({ rootReleased: scratch }));
}

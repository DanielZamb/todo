import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { withCleanup } from "../../src/cleanup-error.mjs";
import { withCandidate15Runner } from "../../src/index.ts";
import { sandboxExec } from "../../src/isolation.ts";
import {
  startGroup,
  stopGroup,
  untilAborted,
} from "../../src/process-group.ts";
import { protectScratch, withScratch } from "../../src/scratch.ts";

import { boundary, openControlLease, waitFor } from "./control-lease.ts";
import { withFinalKeychainWatch } from "./keychain-watch.ts";

const [binDirectory, executable, entry, archive] = process.argv.slice(2);
assert.ok(binDirectory && executable && entry && archive);
assert.ok([binDirectory, executable, entry, archive].every(isAbsolute));

function pin(file: string, expected: string) {
  const raw = execFileSync("/usr/bin/shasum", ["-a", "256", file], {
    encoding: "utf8",
    timeout: 5000,
  });
  assert.equal(raw.split(/\s/u)[0], expected);
  return expected;
}

const report = (fields: Record<string, unknown>) =>
  console.log(JSON.stringify({ boundary, ...fields }));
report({
  kind: "binary-identities",
  archive: pin(
    archive,
    "4af51382278d00291dfcda265eddd9bab6e98cebb09f46aadc8438bf606de162",
  ),
  electron: pin(
    executable,
    "113960c9bbaeb4c45e9d7080b2f94135a4b3c2cc285de312fb337fb834e3c34c",
  ),
  cli: pin(
    join(binDirectory, "todo"),
    "fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3",
  ),
  server: pin(
    join(binDirectory, "todo-server"),
    "e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1",
  ),
});
const signal = AbortSignal.timeout(210_000);
const evidence = (pgid: number, remaining: number, unreaped: number) =>
  report({ kind: "group", pgid, remaining, unreaped });
const nodeRuntime = Bun.which("bun");
assert.ok(nodeRuntime);
const path = fileURLToPath(new URL("./readiness-client.ts", import.meta.url));

await withCandidate15Runner(
  {
    binDirectory,
    signal,
    onGroupExit: evidence,
    onIsolation: (controls) => report({ kind: "candidate-controls", controls }),
    onListen: (pgid, port) => report({ kind: "listener", pgid, port }),
  },
  async (runner) => {
    assert.deepEqual(
      runner.identity,
      JSON.parse(await readFile(join(binDirectory, "receipt.json"), "utf8"))
        .identity,
    );
    report({ kind: "candidate-identity", identity: runner.identity });
    await runner.withSession(async (session) => {
      const init = await session.cli(
        [
          "--profile",
          "fixture-electron",
          "--format",
          "json",
          "init",
          "--password-stdin",
        ],
        { stdin: "scratch verification passphrase\n" },
      );
      report({ kind: "scratch-profile", ...init });
      assert.equal(init.exitCode, 0);
      assert.equal(JSON.parse(init.stdout).status, "initialized");
      const port = session.port;
      assert.ok(port > 0 && port !== 4310 && port !== 14310);
      await withScratch("m1-7-ready", async (root, env) => {
        const data = join(root, "todo-s01-verify-data");
        await mkdir(data, { mode: 0o700 });
        const lease = await openControlLease(root, env, evidence);
        const run = async () => {
          const watch = startGroup(
            [
              "/usr/bin/log",
              "stream",
              "--level",
              "info",
              "--style",
              "compact",
              "--predicate",
              'process == "SecurityAgent" OR (eventMessage CONTAINS[c] "keychain" AND eventMessage CONTAINS[c] "notification")',
            ],
            { cwd: root, env },
          );
          const notified = () =>
            watch.stdout
              .split("\n")
              .some((line) => /^\d{4}-\d{2}-\d{2}/u.test(line));
          const observe = async () => {
            await waitFor(
              () =>
                watch.stdout.includes("Filtering the log data") ||
                !watch.running,
              AbortSignal.timeout(5000),
            );
            if (!watch.running)
              throw new Error(`Log watch failed: ${watch.stderr}`);
            const app = startGroup(
              [
                sandboxExec,
                "-f",
                lease.profile,
                nodeRuntime,
                path,
                executable,
                entry,
              ],
              {
                cwd: root,
                streamStdin: true,
                env: {
                  ...env,
                  HOME: session.home,
                  USERPROFILE: session.home,
                  TMPDIR: join(dirname(session.home), "tmp"),
                  TODO_ELECTRON_VERIFY_HOST: "1",
                  TODO_ELECTRON_DATA: data,
                  TODO_ELECTRON_CONTROLS: lease.config,
                  TODO_SERVER_URL: `http://127.0.0.1:${port}`,
                  ELECTRON_ENABLE_LOGGING: "1",
                },
              },
            );
            report({
              kind: "watching",
              home: session.home,
              userData: data,
              port,
              pgid: app.pgid,
            });
            await withFinalKeychainWatch({
              async use() {
                const end = AbortSignal.any([
                  signal,
                  AbortSignal.timeout(155_000),
                ]);
                const controls = await lease.releaseAfter(
                  () => app.stdout,
                  () => app.running,
                  AbortSignal.any([end, AbortSignal.timeout(20_000)]),
                );
                report({ kind: "control-lease", ...controls });
                await waitFor(
                  () =>
                    app.stdout.includes('"kind":"ready"') ||
                    !app.running ||
                    notified() ||
                    !watch.running,
                  end,
                );
                if (notified() || !watch.running)
                  throw new Error(
                    "Voided by Keychain notification or log watch failure",
                  );
                if (app.stdout.includes('"kind":"ready"') && app.running) {
                  if (notified() || !watch.running)
                    throw new Error(
                      "Voided by Keychain notification or log watch failure",
                    );
                  app.stdinStream?.end("go\n");
                }
                await waitFor(
                  () => !app.running || notified() || !watch.running,
                  end,
                );
                if (notified() || !watch.running)
                  throw new Error(
                    "Voided by Keychain notification or log watch failure",
                  );
                const status = await untilAborted(
                  AbortSignal.timeout(5000),
                  () => app.exited,
                );
                report({ kind: "readiness-client-exit", status });
                assert.equal(status.exitCode, 0);
              },
              async drain() {
                await withCleanup(
                  () =>
                    protectScratch(root, () => stopGroup(app.pgid, evidence)),
                  () => process.stdout.write(app.stdout),
                  () => process.stderr.write(app.stderr),
                );
              },
              snapshot: () => ({
                notification: notified(),
                running: watch.running,
              }),
              onFinal: (result) =>
                report({ kind: "keychain-watch", ...result }),
            });
          };
          await withCleanup(observe, () =>
            protectScratch(root, () => stopGroup(watch.pgid, evidence)),
          );
        };
        await withCleanup(run, () => protectScratch(root, () => lease.close()));
      });
    });
  },
);

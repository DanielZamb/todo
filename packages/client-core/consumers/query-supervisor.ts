import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { waitFor } from "../../../harness/scripts/electron/control-lease.ts";
import { withFinalKeychainWatch } from "../../../harness/scripts/electron/keychain-watch.ts";
import { proveIsolation, sandboxExec } from "../../../harness/src/isolation.ts";
import {
  runGroup,
  startGroup,
  stopGroup,
} from "../../../harness/src/process-group.ts";

const [root, mode, ...args] = process.argv.slice(2);
assert.ok(root && isAbsolute(root));
const env = {
  PATH: process.env.PATH ?? "/usr/bin:/bin",
  HOME: join(root, "h"),
  USERPROFILE: join(root, "h"),
  TMPDIR: join(root, "t"),
};
const evidence = (pgid: number, live: number, zombies: number) =>
  console.log(JSON.stringify({ pgid, live, zombies }));
const profile = join(root, "isolation.sb");
if (mode === "controls") {
  for (const path of [env.HOME, env.TMPDIR])
    mkdirSync(path, { recursive: true, mode: 0o700 });
  await proveIsolation(root, env, console.log, evidence);
} else if (mode === "electron") {
  const [executable, host] = args;
  assert.ok(executable && host && isAbsolute(executable) && isAbsolute(host));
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
    watch.stdout.split("\n").some((line) => /^\d{4}-\d{2}-\d{2}/u.test(line));
  try {
    await waitFor(
      () => watch.stdout.includes("Filtering the log data") || !watch.running,
      AbortSignal.timeout(5000),
    );
    assert.ok(watch.running, watch.stderr);
    await withFinalKeychainWatch({
      use: async () => {
        const result = await runGroup(
          [
            sandboxExec,
            "-f",
            profile,
            executable,
            "--no-sandbox",
            "--disable-gpu",
            "--use-mock-keychain",
            "--enable-logging=stderr",
            host,
          ],
          { cwd: root, env, timeoutMs: 45_000, evidence },
        );
        process.stdout.write(result.stdout);
        process.stderr.write(result.stderr);
        assert.equal(result.exitCode, 0);
      },
      drain: async () => {},
      snapshot: () => ({ running: watch.running, notification: notified() }),
      onFinal: (result) =>
        console.log(JSON.stringify({ kind: "keychain-watch", ...result })),
    });
  } finally {
    await stopGroup(watch.pgid, evidence);
  }
} else {
  const stockRun = mode === "protected";
  const [command, ...parameters] = args;
  assert.ok(command);
  assert.ok(stockRun || mode === "build" || mode === "gate");
  const result = await runGroup(
    stockRun
      ? [sandboxExec, "-f", profile, command, ...parameters]
      : [command, ...parameters],
    {
      cwd: stockRun ? env.HOME : process.cwd(),
      env: stockRun
        ? env
        : { ...env, ...(mode === "build" ? { HOME: homedir() } : {}) },
      timeoutMs: stockRun ? 35_000 : 150_000,
      evidence,
    },
  );
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  console.log(JSON.stringify({ exit: result.exitCode, signal: result.signal }));
  process.exitCode = result.exitCode ?? 1;
}

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { proveIsolation, sandboxExec } from "../../../harness/src/isolation.ts";
import { runGroup } from "../../../harness/src/process-group.ts";

const [root, caller, server, seed] = process.argv.slice(2);
assert.ok(
  root &&
    caller &&
    server &&
    seed &&
    [root, caller, server, seed].every(isAbsolute),
);
const env = {
  HOME: join(root, "h"),
  USERPROFILE: join(root, "h"),
  TMPDIR: join(root, "tmp"),
  PATH: process.env.PATH ?? "/usr/bin:/bin",
};
for (const path of [env.HOME, env.TMPDIR]) mkdirSync(path, { mode: 0o700 });
const evidence = (pgid: number, live: number, zombies: number) =>
  console.log(JSON.stringify({ pgid, live, zombies }));
const profile = await proveIsolation(root, env, console.log, evidence);
const result = await runGroup(
  [sandboxExec, "-f", profile, caller, server, seed],
  {
    cwd: env.HOME,
    env,
    timeoutMs: 30_000,
    evidence,
  },
);
console.log(result.stdout.trim());
if (result.stderr) console.error(result.stderr.trim());
console.log(JSON.stringify({ exit: result.exitCode, signal: result.signal }));
assert.equal(result.exitCode, 0);
assert.equal(result.signal, null);

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { proveIsolation, sandboxExec } from "../../../harness/src/isolation.ts";
import { runGroup } from "../../../harness/src/process-group.ts";

const [root, action, ...args] = process.argv.slice(2);
assert.ok(root && isAbsolute(root));
const env = {
  HOME: join(root, "h"),
  USERPROFILE: join(root, "h"),
  TMPDIR: join(root, "t"),
  PATH: process.env.PATH ?? "/usr/bin:/bin",
};
const evidence = (pgid: number, live: number, zombies: number) =>
  console.log(JSON.stringify({ pgid, live, zombies }));
if (action === "controls") {
  for (const dir of [env.HOME, env.TMPDIR]) mkdirSync(dir, { mode: 0o700 });
  await proveIsolation(root, env, console.log, evidence);
} else {
  const [binary, mode, value] = args;
  assert.ok(action === "run" && binary && mode && isAbsolute(binary));
  const result = await runGroup(
    [
      sandboxExec,
      "-f",
      join(root, "isolation.sb"),
      binary,
      mode,
      ...(value ? [value] : []),
    ],
    { cwd: env.HOME, env, timeoutMs: 20_000, evidence },
  );
  if (result.stdout) console.log(result.stdout.trim());
  if (result.stderr) console.error(result.stderr.trim());
  console.log(JSON.stringify({ exit: result.exitCode, signal: result.signal }));
  process.exitCode = result.exitCode ?? 1;
}

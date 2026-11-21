import assert from "node:assert/strict";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { proveIsolation, sandboxExec } from "../src/isolation.ts";
import { runGroup } from "../src/process-group.ts";
import { withScratch } from "../src/scratch.ts";

const [binary] = process.argv.slice(2);
assert.ok(binary && isAbsolute(binary));
const fixture = fileURLToPath(
  new URL("../fixtures/m1-8/health-additions.json", import.meta.url),
);

await withScratch("m18-compiled", async (root, env) => {
  const evidence = (pgid: number, remaining: number, unreaped: number) => {
    console.log(JSON.stringify({ pgid, remaining, unreaped }));
    assert.equal(remaining + unreaped, 0);
  };
  const profile = await proveIsolation(root, env, console.log, evidence);
  const result = await runGroup([sandboxExec, "-f", profile, binary, fixture], {
    cwd: root,
    env,
    timeoutMs: 10_000,
    evidence,
  });
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  console.log(
    JSON.stringify({ exitCode: result.exitCode, signal: result.signal }),
  );
  assert.equal(result.exitCode, 0);
});

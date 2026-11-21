import assert from "node:assert/strict";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { proveIsolation, sandboxExec } from "../../src/isolation.ts";
import { runGroup } from "../../src/process-group.ts";
import { withScratch } from "../../src/scratch.ts";
import { boundary } from "./control-lease.ts";

const [binary] = process.argv.slice(2);
assert.ok(
  binary && isAbsolute(binary),
  "Pass the absolute compiled consumer path",
);
const fixtures = ["search.json", "complete.json"].map((file) =>
  fileURLToPath(new URL(`../../fixtures/m1-7/${file}`, import.meta.url)),
);
const report = (record: unknown) =>
  console.log(
    JSON.stringify({
      boundary,
      evidence: "controlled compiled consumer",
      record,
    }),
  );
await withScratch("m1-7-compiled", async (root, env) => {
  const group = (pgid: number, remaining: number, unreaped: number) => {
    report({ pgid, remaining, unreaped });
    assert.equal(remaining + unreaped, 0);
  };
  const sandbox = await proveIsolation(root, env, report, group);
  const result = await runGroup(
    [sandboxExec, "-f", sandbox, binary, ...fixtures],
    {
      cwd: root,
      env,
      timeoutMs: 10000,
      evidence: group,
    },
  );
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  report({ exitCode: result.exitCode, signal: result.signal });
  assert.equal(result.exitCode, 0);
});

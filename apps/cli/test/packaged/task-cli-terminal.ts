import assert from "node:assert/strict";
import { join } from "node:path";
import { sandboxExec } from "../../../../harness/src/isolation.ts";
import {
  type GroupEvidence,
  runGroup,
  stopGroup,
} from "../../../../harness/src/process-group.ts";

export async function proveTerminal({
  root,
  env,
  sandbox,
  cli,
  database,
  secret,
  group,
  task,
}: {
  root: string;
  env: Record<string, string>;
  sandbox: string;
  cli: string;
  database: string;
  secret: string;
  group: GroupEvidence;
  task?: string;
}) {
  const result = await runGroup(
    [
      sandboxExec,
      "-f",
      sandbox,
      "/usr/bin/expect",
      join(import.meta.dirname, "task-terminal.exp"),
      task ? "delete" : "login",
      cli,
      database,
      ...(task ? [task] : []),
    ],
    {
      cwd: root,
      env,
      stdin: task ? "\n" : `${secret}\n`,
      timeoutMs: 8500,
      evidence: group,
    },
  );
  assert(!result.stdout.includes(secret) && !result.stderr.includes(secret));
  const pid = /PTY child (\d+)/u.exec(result.stdout)?.[1];
  assert(pid);
  await stopGroup(Number(pid), group, () => false);
  assert.equal(result.exitCode, 0, JSON.stringify(result));
  assert.match(
    result.stdout,
    task ? /Delete Task and remove these Dependencies\?/u : /Owner passphrase/u,
  );
  if (!task) assert.match(result.stdout, /logged in as owner \(expires /u);
  else assert.match(result.stdout, /Cancelled/u);
  console.log(
    JSON.stringify({ pty: task ? "delete declined" : "masked login", result }),
  );
}

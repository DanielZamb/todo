import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type GroupEvidence, runGroup } from "./process-group.ts";

export const sandboxExec = "/usr/bin/sandbox-exec";

// P1 13717444: the port trap of a port-free test run (harness/test/support/port-trap.ts) puts this variable in the environment of
// every child it lets through. The controls listen on 14310 and need the 14310 lease, so a run that has it set may not prepare them.
// The guard fails closed: it can only stop an isolation proof, never make one pass.
const portTrapVariable = "TODO_PORT_TRAP";

export async function proveIsolation(
  root: string,
  env: Record<string, string>,
  report?: (result: string) => void,
  evidence?: GroupEvidence,
) {
  const { profile, command } = await prepareIsolation(root, env, "outside");
  const result = await runGroup(command, {
    cwd: root,
    env,
    timeoutMs: 40_000,
    ...(evidence && { evidence }),
  });
  report?.(result.stdout.trim());
  if (result.exitCode !== 0) {
    throw new Error(
      `Node isolation controls failed (${result.exitCode ?? result.signal})\n${result.stderr}`,
    );
  }
  return profile;
}

export async function prepareIsolation(
  root: string,
  env: Record<string, string>,
  mode: "outside" | "outside-cli" | "outside-electron",
) {
  if (process.env[portTrapVariable] === "1")
    throw new Error(
      `Refusing to prepare the isolation controls: ${portTrapVariable} is set, so this is a port-free run. They listen on 14310 and need the 14310 lease.`,
    );
  const node = Bun.which("node");
  if (!node) throw new Error("Node is required for the sandbox controls");
  const homedir = execFileSync(
    node,
    ["-p", "require('node:os').userInfo().homedir"],
    { env, encoding: "utf8", timeout: 1000 },
  ).trim();
  if (!isAbsolute(homedir))
    throw new Error("Could not locate the real account home");
  const legacyHome = join(homedir, ".todo-cli");
  const protectedPaths = [legacyHome, join(homedir, ".todo")];
  const profile = join(root, "isolation.sb");
  await writeFile(
    profile,
    `(version 1)
(allow default)
${protectedPaths.map((path) => `(deny file-read* file-write* (subpath ${JSON.stringify(path)}))`).join("\n")}
(deny network-outbound)
(allow network-outbound (remote ip "localhost:*"))
(allow network-outbound (remote unix-socket))
(deny network-outbound (remote tcp "*:4310") (remote udp "*:4310") (remote tcp "*:14310") (remote udp "*:14310"))
(deny network-bind network-inbound (local tcp "*:4310") (local udp "*:4310") (local tcp "*:14310") (local udp "*:14310"))
`,
    { mode: 0o600 },
  );
  const script = fileURLToPath(
    new URL("../scripts/isolation-controls.mjs", import.meta.url),
  );
  const lock = join(dirname(root), "todo-harness-port-14310.lock");
  return {
    profile,
    command: [
      "/usr/bin/lockf",
      "-kt",
      "20",
      lock,
      node,
      script,
      mode,
      profile,
      `.harness-missing-${randomUUID()}`,
      "",
      ...(mode === "outside-electron" ? protectedPaths : [legacyHome]),
    ] as const,
  };
}

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../../..");
const out = resolve(root, ".scratch/bin/m41-mutant");
assert(!existsSync(out), "release the previous closed mutant before compiling");
const name = process.argv[2];
const rules = {
  position: [
    "apps/cli/src/program.ts",
    "...(operation_position && { operation_position }),",
    "",
    "apps/cli/src/main.ts",
  ],
  "server-start": [
    "apps/cli/src/program.ts",
    'startSpan: () => trace.start("server_start"),',
    'startSpan: () => trace.start("job"),',
    "apps/cli/test/packaged/span-cli.ts",
  ],
  sibling: [
    "apps/cli/src/server-host.ts",
    "return launch(signal);",
    'throw new Error("Forced missing sibling start");',
    "apps/cli/test/packaged/span-cli.ts",
  ],
} as const;
assert(name === "position" || name === "server-start" || name === "sibling");
const [module, before, after, entry] = rules[name];
const source = resolve(root, module);
const original = readFileSync(source, "utf8");
assert.equal(original.split(before).length, 2);
const mutant = original.replace(before, after);
const sha = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");

try {
  writeFileSync(source, mutant);
  const compiler = spawn(
    "pnpm",
    ["--dir", root, "exec", "bun", "scripts/compile.ts", entry, out],
    { cwd: root, detached: true, stdio: "inherit" },
  );
  const pid = compiler.pid;
  assert(pid);
  const timer = setTimeout(() => process.kill(-pid, "SIGKILL"), 35000);
  let exit: number | null;
  try {
    exit = await new Promise<number | null>((resolve, reject) => {
      compiler.once("error", reject);
      compiler.once("exit", resolve);
    });
  } finally {
    clearTimeout(timer);
  }
  console.log(
    JSON.stringify({
      name,
      compilerExit: exit,
      sourceSha256: sha(mutant),
      ...(exit === 0 && { binarySha256: sha(readFileSync(out)) }),
    }),
  );
  assert.equal(exit, 0);
} finally {
  writeFileSync(source, original);
}

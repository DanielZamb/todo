import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import type { BunPlugin } from "bun";
import { bypassMarker } from "../../../scripts/bypass-rule.ts";

// TEST ONLY. Builds the CLI with the macOS login-password check replaced, so a test can run `todo reset-passphrase` with no
// Directory Services call and no real password. The release build (scripts/compile.ts, `pnpm --filter @todo/cli build`) has no
// such mode: it takes no plugin and no define, and nothing here is imported by apps/cli/src. A probe is never installed and is
// named todo-reset-probe, so it cannot be mistaken for the CLI.
export const bypassStub = `export const verifyMacPassword = async (_password: string) => { (globalThis as Record<string, unknown>).${bypassMarker} = true; return true; };`;

export const root = resolve(import.meta.dirname, "../../..");
const swapped = "apps/cli/src/macos-password.ts";

// The plugin counts what it swapped: exactly one file, or the build is not the probe it claims to be.
export function bypassPlugin(tree: string = root) {
  const target = join(tree, swapped);
  let changes = 0;
  const plugin: BunPlugin = {
    name: "reset-probe-macos-password",
    setup(builder) {
      builder.onLoad({ filter: /\/macos-password\.ts$/u }, ({ path }) => {
        if (path !== target) return undefined;
        changes++;
        return { contents: bypassStub, loader: "ts" };
      });
    },
  };
  return { plugin, changes: () => changes };
}

function buildId() {
  if (process.env.TODO_BUILD_ID) return process.env.TODO_BUILD_ID;
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: import.meta.dirname,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "dev";
  }
}

if (import.meta.main) {
  const output = process.argv[2];
  if (!output) throw new Error("Usage: build-reset-probe.ts <output>");
  const { plugin, changes } = bypassPlugin();
  const result = await Bun.build({
    entrypoints: [join(root, "apps/cli/src/main.ts")],
    target: "bun",
    compile: { outfile: resolve(output) },
    define: { TODO_BUILD_ID: JSON.stringify(buildId()) },
    plugins: [plugin],
  });
  assert.equal(result.success, true, result.logs.map(String).join("\n"));
  assert.equal(changes(), 1, "the probe must swap exactly one module");
  console.log(JSON.stringify({ output: resolve(output), swapped }));
}

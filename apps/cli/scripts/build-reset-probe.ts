import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { BunPlugin } from "bun";
import { bypassMarker } from "../../../scripts/bypass-rule.ts";

// TEST ONLY. Builds the CLI with the macOS login-password check replaced, so a test can run `todo reset-passphrase` with no
// Directory Services call and no real password. The release build (scripts/compile.ts, `pnpm --filter @todo/cli build`) has no
// such mode: it takes no plugin and no define, and nothing here is imported by apps/cli/src. A probe is never installed and is
// named todo-reset-probe, so it cannot be mistaken for the CLI.
export const bypassStub = `export const verifyMacPassword = async (_password: string) => { (globalThis as Record<string, unknown>).${bypassMarker} = true; return true; };`;

export const root = resolve(import.meta.dirname, "../../..");
const swapped = "apps/cli/src/macos-password.ts";

// The plugin counts what it swapped: exactly one file, or the build is not the probe it claims to be. Bun hands a plugin real
// paths, and the user temp folder is /var under /private/var, so the tree is resolved first.
export function bypassPlugin(tree: string = root) {
  const target = join(realpathSync(tree), swapped);
  let changes = 0;
  const plugin: BunPlugin = {
    name: "reset-probe-macos-password",
    setup(builder) {
      builder.onLoad({ filter: /[/\\]macos-password\.ts$/u }, ({ path }) => {
        if (resolve(path) !== target) return undefined;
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

const usage =
  "Usage: build-reset-probe.ts <output> [--tree <source root> --build-id <id>]";

// `--tree` builds another tree with the same swap (the candidate 15 clone, whose apps/cli/src/macos-password.ts is at the same path) and
// `--build-id` names its build, so the probe prints the stock `todo --version` line. Both or neither.
export function parseProbeArguments(argv: ReadonlyArray<string>) {
  const [output, ...rest] = argv;
  if (!output || output.startsWith("--")) throw new Error(usage);
  let tree: string | undefined;
  let id: string | undefined;
  for (let at = 0; at < rest.length; at += 2) {
    const value = rest[at + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(usage);
    if (rest[at] === "--tree") tree = value;
    else if (rest[at] === "--build-id") id = value;
    else throw new Error(usage);
  }
  if ((tree === undefined) !== (id === undefined)) throw new Error(usage);
  return {
    output,
    ...(tree !== undefined && id !== undefined && { tree, id }),
  };
}

if (import.meta.main) {
  const {
    output,
    tree = root,
    id = buildId(),
  } = parseProbeArguments(process.argv.slice(2));
  const entry = join(resolve(tree), "apps/cli/src/main.ts");
  const outfile = resolve(output);
  const define = { TODO_BUILD_ID: JSON.stringify(id) };
  // A bundle first, in memory: if the swap does not happen exactly once (no command imports the check yet, or the tree is not the
  // tree it claims to be) nothing is compiled and nothing is left behind.
  const dry = bypassPlugin(tree);
  const bundled = await Bun.build({
    entrypoints: [entry],
    target: "bun",
    define,
    plugins: [dry.plugin],
  });
  assert.equal(bundled.success, true, bundled.logs.map(String).join("\n"));
  assert.equal(dry.changes(), 1, "the probe must swap exactly one module");
  // Bun leaves a temporary copy of its runtime in the working directory while it compiles: candidate 15's compile.ts runs in the
  // output's directory for the same reason, so the source tree stays clean.
  mkdirSync(dirname(outfile), { recursive: true });
  process.chdir(dirname(outfile));
  const { plugin, changes } = bypassPlugin(tree);
  const result = await Bun.build({
    entrypoints: [entry],
    target: "bun",
    compile: { outfile },
    define,
    plugins: [plugin],
  });
  assert.equal(result.success, true, result.logs.map(String).join("\n"));
  assert.equal(changes(), 1, "the probe must swap exactly one module");
  console.log(JSON.stringify({ output: outfile, swapped }));
}

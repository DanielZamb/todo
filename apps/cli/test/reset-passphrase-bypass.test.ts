import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import {
  bypassMarker,
  bypassViolations,
} from "../../../scripts/bypass-rule.ts";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { linkFolder } from "../../../scripts/test-files.ts";
import {
  bypassPlugin,
  bypassStub,
  parseProbeArguments,
  root,
} from "../scripts/build-reset-probe.ts";

// M6-6. The release CLI has no way to skip the macOS login-password check, and the test-only probe has no way to keep it. Both are
// bundled in memory from the same entry point the compiled binaries are built from (compile embeds this bundle), so the scan runs in
// every `pnpm check`; the compiled binaries are scanned by the packaged entry reset-passphrase-release.test.ts.

async function bundle(
  entry: string,
  plugins: Parameters<typeof Bun.build>[0]["plugins"],
) {
  const result = await Bun.build({
    entrypoints: [join(root, entry)],
    target: "bun",
    define: { TODO_BUILD_ID: JSON.stringify("bundle-scan") },
    ...(plugins && { plugins }),
  });
  expect(result.success).toBe(true);
  const [output] = result.outputs;
  return (await output?.text()) ?? "";
}

const checkOnly = "apps/cli/test/fixtures/macos-password-entry.ts";
const release = "apps/cli/src/main.ts";

it("keeps the real dscl check in a bundle that reaches it, and no bypass", async () => {
  const bundled = await bundle(checkOnly, undefined);
  expect(bundled).toContain("/usr/bin/dscl");
  expect(bundled).toContain("-authonly");
  expect(bundled).not.toContain(bypassMarker);
}, 120_000);

it("swaps the check out of the probe bundle, and only the check", async () => {
  const { plugin, changes } = bypassPlugin();
  const probe = await bundle(checkOnly, [plugin]);
  expect(changes()).toBe(1);
  expect(probe).toContain(bypassMarker);
  expect(probe).not.toContain("-authonly");
  expect(probe).not.toContain("/usr/bin/dscl");
  expect(probe).toContain("verifyMacPassword");
}, 120_000);

it("swaps nothing when the plugin is pointed at another tree", async () => {
  const { plugin, changes } = bypassPlugin(join(root, "apps/cli/test"));
  const bundled = await bundle(checkOnly, [plugin]);
  expect(changes()).toBe(0);
  expect(bundled).not.toContain(bypassMarker);
  expect(bundled).toContain("-authonly");
}, 120_000);

it("has no bypass in the release entry point's bundle, and keeps the real dscl check", async () => {
  const bundled = await bundle(release, undefined);
  expect(bundled).not.toContain(bypassMarker);
  expect(bundled).toContain("/usr/bin/dscl");
  expect(bundled).toContain("-authonly");
}, 120_000);

it("swaps the dscl check out of the CLI entry bundle once under the probe plugin", async () => {
  const { plugin, changes } = bypassPlugin();
  const bundled = await bundle(release, [plugin]);
  expect(changes()).toBe(1);
  expect(bundled).toContain(bypassMarker);
  expect(bundled).not.toContain("/usr/bin/dscl");
  expect(bundled).not.toContain("-authonly");
}, 120_000);

it("finds its module through a symlinked tree, as the user temp folder is /var under /private/var", async () => {
  const scratch = createScratchDirectory("todo-m66-link-");
  try {
    const link = join(scratch.path, "tree");
    linkFolder(root, link);
    const { plugin, changes } = bypassPlugin(link);
    const probe = await bundle(
      "apps/cli/test/fixtures/macos-password-entry.ts",
      [plugin],
    );
    expect(changes()).toBe(1);
    expect(probe).toContain(bypassMarker);
  } finally {
    scratch.remove();
  }
}, 120_000);

it("reads its arguments: an output alone, or an output with a tree and a build id together", () => {
  expect(parseProbeArguments(["out/todo-reset-probe"])).toEqual({
    output: "out/todo-reset-probe",
  });
  expect(
    parseProbeArguments([
      "out/todo",
      "--tree",
      "/some/tree",
      "--build-id",
      "d9a9ef9a",
    ]),
  ).toEqual({ output: "out/todo", tree: "/some/tree", id: "d9a9ef9a" });
  expect(
    parseProbeArguments([
      "out/todo",
      "--build-id",
      "d9a9ef9a",
      "--tree",
      "/some/tree",
    ]),
  ).toEqual({ output: "out/todo", tree: "/some/tree", id: "d9a9ef9a" });
  for (const bad of [
    [],
    ["--tree", "/some/tree"],
    ["out/todo", "--tree", "/some/tree"],
    ["out/todo", "--build-id", "d9a9ef9a"],
    ["out/todo", "--tree"],
    ["out/todo", "--tree", "--build-id", "x"],
    ["out/todo", "--tree", "--build-id", "--build-id", "y"],
    ["out/todo", "--color", "red", "--tree", "/t", "--build-id", "x"],
  ])
    expect(() => parseProbeArguments(bad)).toThrow(
      "Usage: build-reset-probe.ts <output> [--tree <source root> --build-id <id>]",
    );
});

it("answers yes to any password and leaves its marker, in the stub the probe swaps in", async () => {
  // The stub is run here by itself: nothing in this test reaches Directory Services.
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(bypassStub);
  const verify = new Function(
    js.replace("export const verifyMacPassword =", "return"),
  )() as (password: string) => Promise<boolean>;
  const marked = globalThis as Record<string, unknown>;
  delete marked[bypassMarker];
  expect(await verify("any password")).toBe(true);
  expect(await verify("")).toBe(true);
  expect(marked[bypassMarker]).toBe(true);
  delete marked[bypassMarker];
});

it("lets the marker's literal text appear only where the rule allows", () => {
  const withMarker = (path: string) => ({
    path,
    text: `const mark = "${bypassMarker}";`,
  });
  expect(
    bypassViolations([
      withMarker("apps/cli/src/main.ts"),
      withMarker("apps/cli/src/macos-password.ts"),
      withMarker("apps/electron/src/main.ts"),
      withMarker("packages/client-core/src/provisioning.ts"),
      withMarker("scripts/compile.ts"),
      withMarker("apps/cli/package.json"),
    ]),
  ).toEqual([
    "apps/cli/package.json",
    "apps/cli/src/macos-password.ts",
    "apps/cli/src/main.ts",
    "apps/electron/src/main.ts",
    "packages/client-core/src/provisioning.ts",
    "scripts/compile.ts",
  ]);
  expect(
    bypassViolations([
      withMarker("scripts/bypass-rule.ts"),
      withMarker("scripts/check-structure.ts"),
      withMarker("apps/cli/scripts/build-reset-probe.ts"),
      withMarker("apps/cli/test/reset-passphrase-bypass.test.ts"),
      withMarker("docs/units/M6-6.md"),
      withMarker("harness/fixtures/m6-6/cli-reset-passphrase.json"),
      { path: "apps/cli/src/main.ts", text: "no marker here" },
    ]),
  ).toEqual([]);
});

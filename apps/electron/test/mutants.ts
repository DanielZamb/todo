import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runGroup } from "../../../harness/src/process-group.ts";
import { withScratch } from "../../../harness/src/scratch.ts";

const worktree = fileURLToPath(new URL("../../..", import.meta.url));
const pnpm = Bun.which("pnpm");
assert.ok(pnpm);

const trust = "refuses title-only WebContents";
const browser = "refuses outside files";
const storage = "stores only ciphertext";
const cancellations = "cancels the main request";

const mutations = [
  [
    "endpoint-pin",
    "http-request",
    "value.pin !== endpoint.pin ||",
    "",
    "refuses obsolete pins",
  ],
  [
    "derived-content-length",
    "http-host",
    '([name]) => name !== "content-length"',
    "() => true",
    "lets main derive Content-Length",
  ],
  [
    "sender-identity",
    "ipc",
    "sender === expected &&",
    "sender !== null &&",
    trust,
  ],
  ["main-frame", "ipc", "senderFrame === expected.mainFrame &&", "", trust],
  ["entry-url", "ipc", "entryPage(senderFrame.url)", "true", trust],
  ["local-file", "asset-policy", 'path !== ".." &&', "true &&", browser],
  ["app-root", "asset-policy", "!path.startsWith(`..${sep}`) &&", "", browser],
  ["owned-port", "asset-policy", "url.origin === origin()", "true", browser],
  [
    "early-close",
    "window-load",
    "[closing, loading]",
    "[loading]",
    "settles a valid early window close",
  ],
  [
    "load-failure",
    "window-load",
    "load().then(() =>",
    "load().catch(() => {}).then(() =>",
    "surfaces a load failure",
  ],
  [
    "credential-clear",
    "credentials",
    "value = null;",
    "void value;",
    "holds one credential",
  ],
  [
    "credential-encryption",
    "credentials",
    "storage.encryptString(value)",
    "Buffer.from(value)",
    storage,
  ],
  [
    "canonical-path",
    "http-request",
    "`${url.pathname}${url.search}` !== path ||",
    "",
    "rejects absolute",
  ],
  [
    "admitted-headers",
    "http-request",
    "!forwardedHeaders.has(name.toLowerCase()) ||",
    "",
    "bounds request headers",
  ],
  [
    "redirect",
    "http-pipe",
    'redirect: "error"',
    'redirect: "follow"',
    "refuses redirects",
  ],
  [
    "request-abort",
    "http-pipe",
    "exchange.controller.abort();",
    "",
    cancellations,
  ],
  [
    "reader-cancel",
    "http-pipe",
    "void exchange.reader?.cancel().catch(() => {});",
    "",
    cancellations,
  ],
  [
    "chunk-bound",
    "http-pipe",
    "chunk.slice(0, maxChunkBytes)",
    "chunk",
    "streams a response larger",
  ],
  [
    "request-reuse",
    "http-pipe",
    " || active.get(id) !== exchange",
    "",
    "keeps a replacement request",
  ],
  [
    "local-413",
    "http-host",
    "status: 413,",
    "status: 503,",
    "returns a distinctly local 413",
  ],
] as const;

const windowModes = [
  [
    "remember-wide-only",
    "window-mode",
    "if (window.getContentBounds().width >= wideWindowWidth)",
    "",
    "restores the last settled wide bounds",
  ],
  [
    "settled-wide-size",
    "window-mode",
    "if (!resizing) rememberWideBounds();",
    "rememberWideBounds();",
    "restores the last settled wide bounds",
  ],
  [
    "keep-fullscreen",
    "window-mode",
    'if (window.isFullScreen()) throw new Error("Exit full screen to resize.");',
    "",
    "keeps fullscreen bounds",
  ],
] as const;
const selectedMutations = process.argv.includes("--window-mode")
  ? windowModes
  : mutations;

function guard() {
  const result = execFileSync("/bin/sh", [
    join(worktree, "scripts/disk-guard.sh"),
    "batch",
  ]);
  process.stdout.write(result);
}

await withScratch("e43-mutants", async (root, scratch) => {
  const copy = join(root, "tree");
  const app = join(copy, "apps", "electron");
  await mkdir(copy);
  const env = {
    ...scratch,
    PATH: process.env.PATH ?? "",
    HOME: userInfo().homedir,
    USERPROFILE: userInfo().homedir,
  };
  const run = (command: readonly [string, ...string[]], timeoutMs = 30_000) =>
    runGroup(command, {
      cwd: root,
      env,
      timeoutMs,
      evidence(pgid, live, unreaped) {
        assert.equal(live + unreaped, 0, `Mutant process group ${pgid}`);
      },
    });

  guard();
  const copied = await run([
    "/usr/bin/rsync",
    "-a",
    "--exclude=.git",
    "--exclude=.scratch",
    "--exclude=.orchestrator",
    "--exclude=node_modules",
    "--exclude=dist",
    worktree,
    `${copy}/`,
  ]);
  assert.equal(copied.exitCode, 0, copied.stderr);
  guard();
  const installed = await run(
    [
      pnpm,
      "--dir",
      copy,
      "install",
      "--frozen-lockfile",
      "--offline",
      "--ignore-scripts",
    ],
    45_000,
  );
  assert.equal(installed.exitCode, 0, installed.stderr);
  guard();
  const baseline = await run([pnpm, "--dir", app, "test"]);
  assert.equal(baseline.exitCode, 0, baseline.stdout + baseline.stderr);
  process.stdout.write(JSON.stringify({ baseline: baseline.exitCode }) + "\n");

  for (const [id, module, before, after, test] of selectedMutations) {
    guard();
    const file = join(app, "desktop", `${module}.ts`);
    const source = await readFile(file, "utf8");
    assert.equal(source.split(before).length, 2, id);
    const mutant = source.replace(before, after);
    const sha256 = createHash("sha256").update(mutant).digest("hex");
    try {
      await writeFile(file, mutant);
      const result = await run([pnpm, "--dir", app, "test", "-t", test]);
      const output = result.stdout + result.stderr;
      process.stdout.write(
        JSON.stringify({ id, sha256, exit: result.exitCode, test }) + "\n",
      );
      process.stdout.write(output);
      assert.equal(result.exitCode, 1, id);
      assert.match(output, /1 failed/u, id);
      assert.match(
        output,
        /AssertionError|expected.*reject|Todo response stream is unavailable/u,
        id,
      );
    } finally {
      await writeFile(file, source);
    }
  }
});

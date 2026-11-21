import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { proveIsolation, sandboxExec } from "../../../harness/src/isolation.ts";
import { runGroup } from "../../../harness/src/process-group.ts";
import { withScratch } from "../../../harness/src/scratch.ts";
import { digest, packageDirectory } from "./scratch-app.ts";

const node = Bun.which("node");
assert.ok(node);
const worktree = fileURLToPath(new URL("../../..", import.meta.url));
const source = join(packageDirectory, "desktop", "endpoint.ts");
const fixture = join(packageDirectory, "test", "reconnect-proof.ts");
const report = (fields: Record<string, unknown>) =>
  process.stdout.write(`${JSON.stringify(fields)}\n`);

for (const mode of ["reconnect", "cache-restored"]) {
  const guard = execFileSync("/bin/sh", [
    join(worktree, "scripts", "disk-guard.sh"),
    "batch",
  ]);
  process.stdout.write(guard);
  await withScratch("e43-reconnect", async (root, env) => {
    report({ kind: "scratch-root", mode, root });
    const copied = join(root, "endpoint.ts");
    await copyFile(source, copied);
    if (mode === "cache-restored") {
      const code = await readFile(copied, "utf8");
      const marker = "const discovery = previous.then";
      assert.equal(code.split(marker).length, 2);
      await writeFile(
        copied,
        code.replace(
          marker,
          `if (endpoint) return Promise.resolve(endpoint);\n      ${marker}`,
        ),
      );
    }
    const build = await Bun.build({
      entrypoints: [fixture],
      outdir: root,
      naming: "reconnect.mjs",
      target: "node",
      format: "esm",
      plugins: [
        {
          name: "scratch-endpoint-copy",
          setup(builder) {
            builder.onLoad(
              { filter: /\/desktop\/endpoint\.ts$/u },
              async (input) => {
                assert.equal(input.path, source);
                return {
                  contents: await readFile(copied, "utf8"),
                  loader: "ts",
                };
              },
            );
          },
        },
      ],
    });
    assert.equal(build.success, true, build.logs.join("\n"));
    const compiled = join(root, "reconnect.mjs");
    const evidence = (pgid: number, remaining: number, unreaped: number) => {
      report({ kind: "group-empty", mode, pgid, remaining, unreaped });
      assert.equal(remaining + unreaped, 0);
    };
    const profile = await proveIsolation(
      root,
      env,
      (controls) => report({ kind: "isolation", mode, controls }),
      evidence,
    );
    const result = await runGroup(
      [sandboxExec, "-f", profile, node, compiled],
      {
        cwd: root,
        env: { ...env, TODO_PORT: "0" },
        timeoutMs: 20_000,
        evidence,
      },
    );
    report({
      kind: "proof-exit",
      mode,
      sourceSha256: await digest(copied),
      bundleSha256: await digest(compiled),
      exitCode: result.exitCode,
    });
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    if (mode === "reconnect") {
      assert.equal(result.exitCode, 0, result.stderr);
      assert.match(result.stdout, /"kind":"reconnect-proved"/u);
    } else {
      assert.equal(result.exitCode, 1, result.stderr);
      assert.match(result.stderr, /Socket rediscovery did not publish peer B/u);
    }
    assert.match(result.stdout, /"kind":"peers-closed"/u);
  });
}

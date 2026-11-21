import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { proveIsolation, sandboxExec } from "../../../harness/src/isolation.ts";
import { runGroup } from "../../../harness/src/process-group.ts";
import { withScratch } from "../../../harness/src/scratch.ts";
import {
  destinationRaces,
  reconnectVariants,
} from "../../../packages/client-core/test/reconnect-cases.ts";
import { removals as authRemovals } from "./auth-rule-removals.ts";
import { digest, packageDirectory } from "./scratch-app.ts";
import { taskRuleRemovals } from "./task-rule-removals.ts";

const removals: typeof authRemovals = [...authRemovals, ...taskRuleRemovals];

const worktree = fileURLToPath(new URL("../../..", import.meta.url));
const caller = join(packageDirectory, "test/auth-rule-caller.ts");
const nativeCaller = join(packageDirectory, "test/reconnect-proof.ts");
const chosen = new Set(process.argv.slice(2));
for (const name of chosen) {
  assert.ok(
    name === "baseline" || removals.some((rule) => rule.name === name),
    "Unknown proof case",
  );
}
const report = (fields: object) =>
  process.stdout.write(JSON.stringify(fields) + "\n");
const guard = () =>
  process.stdout.write(
    execFileSync("/bin/sh", [join(worktree, "scripts/disk-guard.sh"), "batch"]),
  );

guard();
await withScratch("m45-rules", async (root, env, cleanup) => {
  const census = (pgid: number, remaining: number, unreaped: number) => {
    assert.equal(remaining + unreaped, 0);
    report({ kind: "group-empty", pgid, remaining, unreaped });
  };
  const isolation = await proveIsolation(
    root,
    env,
    (controls) => report({ kind: "isolation", controls }),
    census,
  );

  const variants = [
    {
      name: "baseline",
      entry: caller,
      witnesses: [
        "scope",
        "failure",
        "reconnect",
        "retry-sign-out",
        "late-sign-out",
        "response-first",
        "patch-first",
        "conflict",
        "invalid",
        "lost",
        "task-scope",
        "keychain-attribution",
        "unconfirmed",
        ...reconnectVariants,
        ...destinationRaces,
      ],
    },
    { name: "baseline", entry: nativeCaller, witnesses: ["native-endpoint"] },
    ...removals.map((rule) => ({
      name: rule.name,
      entry: rule.witness === "native-endpoint" ? nativeCaller : caller,
      witnesses: [rule.witness, ...(rule.additionalWitnesses ?? [])],
      rule,
    })),
  ];

  for (const variant of variants) {
    if (chosen.size && !chosen.has(variant.name)) continue;
    guard();
    const buildDir = join(root, "build");
    await mkdir(buildDir, { mode: 0o700 });
    const binary = join(buildDir, "case");
    try {
      const rule = "rule" in variant ? variant.rule : undefined;
      let replacements = 0;
      const bundle = await Bun.build({
        entrypoints: [variant.entry],
        target: "bun",
        outdir: buildDir,
        naming: "case.mjs",
        plugins: rule
          ? [
              {
                name: rule.name,
                setup(builder) {
                  builder.onLoad({ filter: /\.ts$/u }, async ({ path }) => {
                    if (path !== join(worktree, rule.source)) return;
                    const source = await readFile(path, "utf8");
                    assert.equal(
                      [...source.matchAll(new RegExp(rule.marker, "gu"))]
                        .length,
                      1,
                      rule.name,
                    );
                    replacements++;
                    return {
                      contents: source.replace(rule.marker, rule.substitute),
                      loader: "ts",
                    };
                  });
                },
              },
            ]
          : [],
      });
      assert.equal(bundle.success, true, bundle.logs.join("\n"));
      assert.equal(replacements, rule ? 1 : 0, variant.name);
      const compiled = await runGroup(
        [
          process.execPath,
          "build",
          "--compile",
          join(buildDir, "case.mjs"),
          "--outfile",
          binary,
        ],
        { cwd: buildDir, env, timeoutMs: 20_000, evidence: census },
      );
      assert.equal(compiled.exitCode, 0, compiled.stdout + compiled.stderr);
      const sha256 = await digest(binary);
      for (const witness of variant.witnesses) {
        const result = await withScratch("m45-case", (cwd, executionEnv) =>
          runGroup([sandboxExec, "-f", isolation, binary, witness], {
            cwd,
            env: { ...executionEnv, TODO_PORT: "0" },
            timeoutMs: 15_000,
            evidence: census,
          }),
        );
        report({
          kind: "compiled-caller",
          name: variant.name,
          witness,
          sha256,
          compileExit: compiled.exitCode,
          exit: result.exitCode,
        });
        process.stdout.write(result.stdout);
        process.stderr.write(result.stderr);
        assert.equal(result.exitCode, rule ? 1 : 0, variant.name);
        if (rule) assert.match(result.stderr, /AssertionError/u, variant.name);
        if (variant.name === "redispatch-confirmed")
          assert.match(
            result.stderr,
            /Reconnect must never redispatch the write/u,
          );
      }
    } finally {
      cleanup.removeDirectory("build");
    }
  }
});

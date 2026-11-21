import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, readdir, readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  openControlLease,
  waitFor,
} from "../../../harness/scripts/electron/control-lease.ts";
import { withFinalKeychainWatch } from "../../../harness/scripts/electron/keychain-watch.ts";
import { proveIsolation, sandboxExec } from "../../../harness/src/isolation.ts";
import {
  runGroup,
  startGroup,
  stopGroup,
  untilAborted,
} from "../../../harness/src/process-group.ts";
import { withScratch } from "../../../harness/src/scratch.ts";
import { authStockCaptures } from "./auth-stock-probe.ts";
import { authVisualCaptures } from "./auth-visual-probe.ts";
import { object } from "./auth-window.ts";
import { readProcessTable, watchMatches } from "./keychain-attribution.ts";
import { rendererMutation } from "./renderer-mutations.ts";
import {
  digest,
  isRendererCase,
  packageDirectory,
  type ScratchCase,
  scratchApp,
} from "./scratch-app.ts";
import { searchCaptures } from "./search-probe.ts";
import { taskDetailsCaptures } from "./task-details-stock-probe.ts";
import {
  taskStockCaptures,
  taskStockTokenCaptures,
} from "./task-stock-probe.ts";

const [runtimeArg, serverArg, requested = "shell", removeRule] =
  process.argv.slice(2);
assert.ok(
  runtimeArg && isAbsolute(runtimeArg),
  "Supply the absolute verified Electron executable.",
);
assert.ok(
  serverArg && isAbsolute(serverArg),
  "Supply the absolute stock todo-server executable.",
);
const runtime = runtimeArg;
const server = serverArg;
const cases: ScratchCase[] = [
  "shell",
  "stock",
  "controlled",
  "external",
  "renderer",
  "auth-baseline",
  "auth-stock",
  "auth-visual",
  "task-stock",
  "task-stock-tokens",
  "task-details-stock",
  "auth-controlled",
  "search-fixture",
  "search-stock",
  "search-appearance",
  "renderer-fixture",
  "interrupted",
];
const scenario = cases.find((candidate) => candidate === requested);
assert.ok(scenario, "Unknown scratch proof case.");
const taskStockTokens = scenario === "task-stock-tokens";
const taskDetails = scenario === "task-details-stock";
const taskStock = scenario === "task-stock" || taskStockTokens || taskDetails;
const searchRun =
  scenario === "search-fixture" ||
  scenario === "search-stock" ||
  scenario === "search-appearance";
const visual = scenario === "auth-visual" || taskStock || searchRun;
const authStock = scenario === "auth-stock" || visual;
const capturesByCase: Partial<Record<ScratchCase, readonly string[]>> = {
  "auth-controlled": ["m45-reconnect"],
  "auth-stock": authStockCaptures,
  "auth-visual": authVisualCaptures,
  "task-stock": taskStockCaptures,
  "task-stock-tokens": taskStockTokenCaptures,
  "task-details-stock": taskDetailsCaptures,
  "search-stock": searchCaptures,
};
if (visual)
  assert.ok(
    removeRule && /^[0-9a-f]{64}$/u.test(removeRule),
    "Supply the verified fresh server SHA-256.",
  );
else
  assert.ok(
    !removeRule || scenario === "renderer-fixture",
    "Rule removal requires the renderer fixture.",
  );
const mutant = !visual && removeRule && rendererMutation(removeRule);
const stock = scenario !== "controlled" && scenario !== "auth-controlled";
const rendererCase = isRendererCase(scenario);
const shell = scenario === "shell" || scenario === "interrupted";
const bun = process.execPath;
const sidecar = join(dirname(server), "libtodo-sqlite3.dylib");
const checksums = {
  electron: "113960c9bbaeb4c45e9d7080b2f94135a4b3c2cc285de312fb337fb834e3c34c",
  server: visual
    ? removeRule
    : scenario === "auth-baseline" || scenario === "auth-stock"
      ? "9dec0a46ec14eff50a3952cbea95d1c1348947bbab95898e390f43d5552401f0"
      : rendererCase
        ? "a59e24cec4307f69ec05d9d79b766176fd325b4359bc30a6bb68b8aa44a61017"
        : "2236ed4c76732cfefecab8b1ad3859a5f944525c0c0a73a9c6c8368e3f508900",
  sidecar: "30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff",
};
function report(kind: string, fields = {}) {
  process.stdout.write(`${JSON.stringify({ kind, ...fields })}\n`);
}
async function checkRuntime(phase: string) {
  const observed = {
    electron: await digest(runtime),
    ...(stock && {
      server: await digest(server),
      sidecar: await digest(sidecar),
    }),
  };
  assert.equal(observed.electron, checksums.electron);
  if (stock) {
    assert.equal(observed.server, checksums.server);
    assert.equal(observed.sidecar, checksums.sidecar);
  }
  report("binary-identities", { phase, ...observed });
}

async function packageHashes(directory: string) {
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  });
  const paths = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .sort();
  return Promise.all(
    paths.map(async (path) => ({
      path,
      sha256: await digest(join(directory, path)),
    })),
  );
}
const interruption = new AbortController();
const interrupted = () =>
  interruption.abort(new Error("Scratch launch interrupted."));
process.once("SIGINT", interrupted);
process.once("SIGTERM", interrupted);

const supervisor = readProcessTable().get(process.pid);
assert.ok(supervisor, "Cannot attribute the scratch supervisor's group.");
const owned = new Set([process.pid, supervisor.pgid]);
const groupEvidence = (pgid: number, remaining: number, unreaped: number) => {
  owned.add(pgid);
  report("group-empty", { pgid, remaining, unreaped });
  assert.equal(remaining + unreaped, 0);
};
const logPredicate =
  'process == "SecurityAgent" OR (eventMessage CONTAINS[c] "keychain" AND eventMessage CONTAINS[c] "notification")';
const fixtureTitle = (result: "passed" | "failed") =>
  createHash("sha256").update(`todo-m43-fixture-${result}`).digest("hex");

try {
  await checkRuntime("before");
  await withScratch("e43", async (root, env) => {
    report("scratch-root", { root });
    const appDirectory = await scratchApp(
      root,
      scenario,
      mutant ? [mutant.plugin] : [],
    );
    const frozenPackage =
      taskStock || searchRun ? await packageHashes(appDirectory) : undefined;
    if (frozenPackage)
      report("window-package", { phase: "before", files: frozenPackage });
    const driver = join(root, "renderer-driver.mjs");
    if (rendererCase) {
      const bundle = await Bun.build({
        entrypoints: [join(packageDirectory, "test/renderer-driver.ts")],
        target: "node",
        format: "esm",
        outdir: root,
        naming: "renderer-driver.mjs",
      });
      assert.ok(bundle.success, bundle.logs.join("\n"));
      report("driver-identity", { sha256: await digest(driver) });
    }
    const profile = await proveIsolation(
      root,
      env,
      (controls) => {
        report("server-controls", { controls });
      },
      groupEvidence,
    );
    const sandbox = [sandboxExec, "-f", profile] as const;
    const service = startGroup(
      stock
        ? [...sandbox, server]
        : [
            ...sandbox,
            bun,
            join(
              packageDirectory,
              "test",
              scenario === "auth-controlled"
                ? "auth-controlled-peer.ts"
                : "controlled-server.ts",
            ),
          ],
      {
        cwd: root,
        env: { ...env, TODO_PORT: "0", TODO_DB: join(env.HOME, "t.db") },
      },
    );
    if (service.pgid !== undefined) owned.add(service.pgid);
    try {
      await waitFor(
        () => service.stdout.includes('"state":"ready"') || !service.running,
        AbortSignal.timeout(15_000),
      );
      assert.ok(service.running, service.stderr);
      const ready: unknown = JSON.parse(
        service.stdout.trim().split("\n")[0] ?? "",
      );
      assert.ok(
        ready &&
          typeof ready === "object" &&
          "port" in ready &&
          typeof ready.port === "number",
      );
      const { port } = ready;
      assert.ok(port > 0 && port !== 4310 && port !== 14310);
      const replacementPort =
        "replacementPort" in ready && typeof ready.replacementPort === "number"
          ? ready.replacementPort
          : undefined;
      if (scenario === "auth-controlled")
        assert.ok(
          replacementPort &&
            replacementPort > 0 &&
            ![port, 4310, 14310].includes(replacementPort),
        );
      report("server-ready", { requestedPort: 0, ...ready });
      if (scenario === "stock" || authStock) {
        const seed = await runGroup(
          [
            ...sandbox,
            bun,
            join(
              packageDirectory,
              "test",
              searchRun
                ? "search-seed.ts"
                : authStock
                  ? "auth-seed.ts"
                  : "seed.ts",
            ),
            ...(taskDetails ? [scenario] : []),
          ],
          {
            cwd: root,
            env,
            timeoutMs: 15_000,
            evidence: groupEvidence,
          },
        );
        assert.equal(seed.exitCode, 0, seed.stderr);
        report("seed-exit", {
          exitCode: seed.exitCode,
          stdout: seed.stdout.trim(),
        });
      }

      const lease = await openControlLease(root, env, groupEvidence);
      const watch = startGroup(
        [
          "/usr/bin/log",
          "stream",
          "--level",
          "info",
          "--style",
          "compact",
          "--predicate",
          logPredicate,
        ],
        { cwd: root, env },
      );
      if (watch.pgid !== undefined) owned.add(watch.pgid);
      const tables = new Map<string, ReturnType<typeof readProcessTable>>();
      const classify = () =>
        watchMatches({ stdout: watch.stdout, owned, tables });
      const notification = () => classify().notification;
      try {
        await waitFor(
          () =>
            watch.stdout.includes("Filtering the log data") || !watch.running,
          AbortSignal.timeout(5000),
        );
        assert.ok(
          watch.running && !notification(),
          "Keychain watch could not be armed.",
        );
        report("keychain-watch-armed", { pgid: watch.pgid });
        const argv = [
          "--no-sandbox",
          "--disable-gpu",
          "--use-mock-keychain",
          appDirectory,
          "--scratch",
        ];
        const start = performance.now();
        report("electron-launch", {
          argv,
          scenario,
          readinessDeadlineMs: 120_000,
        });
        const node = Bun.which("node");
        assert.ok(node);
        const command = rendererCase
          ? [node, driver, runtime, appDirectory, scenario]
          : [runtime, ...argv];
        const app = startGroup([sandboxExec, "-f", lease.profile, ...command], {
          cwd: root,
          env: {
            ...env,
            CFFIXED_USER_HOME: env.HOME,
            TODO_ELECTRON_CONTROLS: lease.config,
            TODO_ELECTRON_SCRATCH_PORT: String(port),
            ...(replacementPort === undefined
              ? {}
              : {
                  TODO_ELECTRON_SCRATCH_REPLACEMENT_PORT:
                    String(replacementPort),
                }),
          },
          streamStdin: true,
        });
        if (app.pgid !== undefined) owned.add(app.pgid);
        const has = (kind: string) => app.stdout.includes(`"kind":"${kind}"`);
        const dead = () => !app.running || notification() || !watch.running;
        await withFinalKeychainWatch({
          async use() {
            await waitFor(
              () => has("electron-main-controls") || dead(),
              AbortSignal.timeout(25_000),
            );
            assert.ok(
              has("electron-main-controls"),
              "Electron did not complete its controls.",
            );
            const controls = await lease.close();
            report("outside-control-lease", controls);
            await waitFor(
              () => has("renderer-loaded") || dead(),
              AbortSignal.any([
                interruption.signal,
                AbortSignal.timeout(120_000),
              ]),
            );
            assert.ok(
              has("renderer-loaded"),
              "Electron exited before the renderer loaded.",
            );
            report("readiness", {
              elapsedMs: Math.round(performance.now() - start),
            });
            if (scenario === "interrupted") {
              process.kill(process.pid, "SIGINT");
              await waitFor(
                () => interruption.signal.aborted,
                AbortSignal.timeout(1000),
              );
              interruption.signal.throwIfAborted();
            }
            const limit = AbortSignal.any([
              interruption.signal,
              AbortSignal.timeout(25_000),
            ]);
            if (rendererCase) {
              app.stdinStream?.end("go\n");
              const status = await untilAborted(limit, () => app.exited);
              report("electron-exit", status);
              if (mutant) {
                assert.equal(status.exitCode, 1, "Mutated caller must exit 1.");
                assert.ok(app.stderr.includes("AssertionError"), app.stderr);
                assert.ok(app.stderr.includes(mutant.witness), app.stderr);
                assert.ok(has("window-closed"));
                assert.ok(
                  app.stdout.includes(
                    '"kind":"native-electron-exit","exitCode":0',
                  ),
                );
                report("mutant-exit", {
                  name: removeRule,
                  witness: mutant.witness,
                  exitCode: status.exitCode,
                });
                return;
              }
              assert.equal(status.exitCode, 0, app.stdout + app.stderr);
              assert.ok(has("renderer-proof-passed"));
              assert.ok(has("window-closed"));
              if (authStock || scenario === "auth-controlled") {
                const captures = capturesByCase[scenario] ?? [];
                for (const name of captures) {
                  const output = join(
                    packageDirectory,
                    "../../.scratch/evidence",
                    `${name}.png`,
                  );
                  await copyFile(join(env.HOME, `${name}.png`), output);
                  report("capture-sha256", {
                    name,
                    sha256: await digest(output),
                  });
                }
              }
              if (scenario === "renderer-fixture") {
                for (const capture of [
                  "wide-light",
                  "wide-dark",
                  "compact-light",
                  "compact-dark",
                  "compact-navigation",
                ]) {
                  const name = `m44-${capture}.png`;
                  const output = join(
                    packageDirectory,
                    "../../.scratch/evidence",
                    name,
                  );
                  await copyFile(join(env.HOME, name), output);
                  report("capture-sha256", {
                    name,
                    sha256: await digest(output),
                  });
                }
              }
              const userData = await readdir(join(env.HOME, "user-data"));
              assert.ok(
                !userData.some((name) => name.startsWith("credential-")),
              );
              return;
            }
            if (!shell && scenario !== "external") {
              const passed = () => app.stdout.includes(fixtureTitle("passed"));
              await waitFor(
                () =>
                  passed() ||
                  app.stdout.includes(fixtureTitle("failed")) ||
                  dead(),
                limit,
              );
              assert.ok(passed(), "Scratch renderer caller did not pass.");
              report("fixture-passed", { scenario });
            }
            if (scenario === "controlled") {
              await waitFor(
                () =>
                  service.stdout.includes('"stream-cancelled"') ||
                  service.stdout.includes('"request-aborted"'),
                limit,
              );
              assert.ok(service.stdout.includes('"redirect-request"'));
              assert.ok(!service.stdout.includes('"redirect-target-reached"'));
            }
            limit.throwIfAborted();
            if (scenario !== "external") {
              app.stdinStream?.write("capture\n");
              await waitFor(
                () => has("capture") || has("capture-failed") || dead(),
                limit,
              );
              assert.ok(has("capture"), "Scratch capture failed.");
              const capture = join(env.HOME, "capture.png");
              const output = join(
                packageDirectory,
                "../../.scratch/evidence",
                `m43-${scenario}-capture.png`,
              );
              await copyFile(capture, output);
              report("capture-sha256", { sha256: await digest(output) });
              app.stdinStream?.end("close\n");
            }
            const status = await untilAborted(limit, () => app.exited);
            report("electron-exit", status);
            assert.equal(status.exitCode, scenario === "external" ? 1 : 0);
            if (scenario === "external")
              assert.ok(
                app.stdout.includes('"kind":"blocked","resource":"navigation"'),
              );
            else assert.ok(has("window-closed"));
            const userData = await readdir(join(env.HOME, "user-data"));
            assert.ok(!userData.some((name) => name.startsWith("credential-")));
          },
          async drain() {
            const status = await stopGroup(app.pgid, groupEvidence);
            report("electron-drained", { ...status, status: app.status });
            const output = app.stdout + app.stderr;
            const inputs =
              authStock || scenario === "auth-controlled"
                ? Object.values(
                    object(
                      JSON.parse(
                        await readFile(
                          join(env.HOME, "auth-input.json"),
                          "utf8",
                        ),
                      ),
                    ),
                  )
                : [];
            const leaked =
              inputs.some(
                (secret) =>
                  typeof secret === "string" && output.includes(secret),
              ) ||
              /m43-(?:scratch-only-passphrase|memory-only-credential|memory-only-clipboard)|(?:tok|ses)_[\da-f]{64}/u.test(
                output,
              );
            report("main-log-secret-scan", { leaked });
            if (leaked)
              throw new Error("Scratch secrets appeared in Electron logs.");
            process.stdout.write(app.stdout);
            process.stderr.write(app.stderr);
            await delay(250);
          },
          snapshot: () => ({
            notification: notification(),
            running: watch.running,
          }),
          onFinal: (receipt) => {
            const { matches, excluded } = classify();
            report("keychain-watch", {
              ...receipt,
              matches,
              excluded,
              excludedCount: excluded.length,
            });
          },
        });
      } finally {
        try {
          await stopGroup(watch.pgid, groupEvidence);
        } finally {
          await lease.close();
          if (frozenPackage) {
            assert.deepEqual(await packageHashes(appDirectory), frozenPackage);
            report("window-package", { phase: "after", unchanged: true });
          }
        }
      }
    } finally {
      await stopGroup(service.pgid, groupEvidence);
      process.stdout.write(service.stdout);
      process.stderr.write(service.stderr);
    }
  });
} catch (error) {
  const reason = interruption.signal.reason;
  if (
    !interruption.signal.aborted ||
    !(
      error === reason ||
      (error instanceof Error &&
        error.name === "AbortError" &&
        error.cause === reason)
    )
  )
    throw error;
  report("interrupted", { scenario });
  process.exitCode = 130;
} finally {
  await checkRuntime("after");
}

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { setTimeout as delay } from "node:timers/promises";
import { withCleanup } from "../../../src/cleanup-error.mjs";
import { sandboxExec } from "../../../src/isolation.ts";
import { loopbackPort } from "../../../src/listener.ts";
import {
  runGroup,
  startGroup,
  stopGroup,
  untilAborted,
} from "../../../src/process-group.ts";
import { digest, verifyDigest } from "../../../src/rewrite/build.ts";
import {
  processText,
  requireEmptyGroup,
  requireReleasedListener,
} from "../../../src/rewrite/process-evidence.ts";
import { protectScratch, withScratch } from "../../../src/scratch.ts";
import { openControlLease, waitFor } from "../control-lease.ts";
import { readProcessTable, watchMatches } from "../keychain-attribution.ts";
import { withFinalKeychainWatch } from "../keychain-watch.ts";
import { packageFiles } from "../rewrite-task-package.ts";
import { fixtureNames, profileName } from "./fixture.ts";
import { benchInterval } from "./interval.ts";

const [
  mode,
  workspace = "",
  runtime = "",
  evidence,
  maybeFixture,
  batchesArg = "",
  repetitionsArg = "",
] = process.argv.slice(2);
assert.ok(
  workspace &&
    runtime &&
    evidence &&
    [workspace, runtime, evidence].every(isAbsolute),
);
const fixturePath = join(
  workspace,
  "harness/scripts/electron/m4-9/fixtures.json",
);
const driver = join(evidence, "drive.mjs");
const dist = join(workspace, "apps/electron/dist");
const bin = join(workspace, ".scratch/bin");
const server = join(bin, "todo-server");
const engine = join(bin, "libtodo-sqlite3.dylib");
const cli = join(bin, "todo");
const manifest = join(evidence, "manifest.json");
const appPackage = JSON.stringify({
  name: "todo-rewrite-harness",
  main: "inactive.cjs",
});
const inactiveEntry = `
const { BrowserWindow } = require("electron");
BrowserWindow.prototype.show = function () { this.showInactive(); };
require("./dist/desktop/main.cjs");
`;
const expectedRuntime =
  "113960c9bbaeb4c45e9d7080b2f94135a4b3c2cc285de312fb337fb834e3c34c";
const git = (args: string[]) => {
  const result = spawnSync("/usr/bin/git", ["-C", workspace, ...args], {
    encoding: "utf8",
    timeout: 2500,
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};
const source = "c5fe8dc5c207f1cb6785a0972c6a61f6b59a7f4c";
const watchSource = "b52d9ebeac816c140493f749e1725411884a662b";
const sourceTree = git(["rev-parse", `${source}^{tree}`]);
const ancestor = git(["merge-base", watchSource, "HEAD"]);
assert.equal(ancestor, watchSource);
assert.equal(
  git([
    "diff",
    source,
    "--",
    "apps",
    "packages",
    "pnpm-lock.yaml",
    ":(exclude)apps/electron/test/keychain-attribution-cases.ts",
  ]),
  "",
);
const attribution = join(
  workspace,
  "harness/scripts/electron/keychain-attribution.ts",
);
assert.equal(git(["diff", watchSource, "--", attribution]), "");
assert.equal(lstatSync(evidence).mode & 0o077, 0);

function identity() {
  verifyDigest(runtime, expectedRuntime);
  return {
    source,
    sourceTree,
    watchSource,
    attribution: digest(attribution),
    interval: digest(join(dirname(fixturePath), "interval.ts")),
    runtime: digest(runtime),
    server: digest(server),
    engine: digest(engine),
    cli: digest(cli),
    dist: packageFiles(dist),
    fixture: digest(fixturePath),
    driver: digest(driver),
    supervisor: digest(import.meta.path),
    appPackage,
    inactiveEntry,
  };
}
if (mode === "freeze") {
  const bundle = await Bun.build({
    entrypoints: [join(dirname(fixturePath), "drive.ts")],
    target: "node",
    format: "esm",
    outdir: evidence,
    naming: "drive.mjs",
  });
  assert.ok(bundle.success, bundle.logs.join("\n"));
  writeFileSync(manifest, `${JSON.stringify(identity(), null, 2)}\n`, {
    mode: 0o600,
    flag: "wx",
  });
  console.log(JSON.stringify({ manifest, sha256: digest(manifest) }));
  process.exit(0);
}
const preflightOnly = mode === "preflight";
assert.ok(mode === "run" || preflightOnly);
const frozen = JSON.parse(readFileSync(manifest, "utf8"));
assert.deepEqual(identity(), frozen);
const fixture = fixtureNames.find((name) => name === maybeFixture);
assert.ok(fixture && batchesArg && repetitionsArg);
const out = join(evidence, preflightOnly ? "preflight" : fixture);
assert.equal(lstatSync(out).mode & 0o077, 0);
assert.deepEqual(readdirSync(out), []);

const controller = new AbortController();
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.once(name, () => controller.abort(new Error(name)));
const signal = AbortSignal.any([
  controller.signal,
  AbortSignal.timeout(240_000),
]);
const report = (record: object) => console.log(JSON.stringify(record));
const write = (file: string, value: string | Uint8Array) =>
  writeFileSync(join(out, file), value, { mode: 0o600, flag: "wx" });
const { snapshot, guard, quiet } = benchInterval(workspace, report);
guard("native-window");
snapshot("native-start");
const initialFront = preflightOnly ? undefined : quiet("native-start");

let scratchRoot = "";
try {
  await withScratch("m49", async (root, env) => {
    scratchRoot = root;
    const app = join(root, "app");
    const database = join(env.HOME, "t.db");
    cpSync(dist, join(app, "dist"), { recursive: true });
    writeFileSync(join(app, "package.json"), appPackage, {
      mode: 0o600,
      flag: "wx",
    });
    const shell = join(app, "inactive.cjs");
    writeFileSync(shell, inactiveEntry, { mode: 0o600, flag: "wx" });
    assert.deepEqual(packageFiles(join(app, "dist")), frozen.dist);
    const node = Bun.which("node");
    assert.ok(node);
    const passphrase = randomUUID();
    const groups = new Set<number>();
    const owned = new Set<number>([process.pid]);
    const supervisor = readProcessTable().get(process.pid);
    assert.ok(supervisor);
    owned.add(supervisor.pgid);
    function groupEvidence(pgid: number, remaining: number, unreaped: number) {
      groups.add(pgid);
      owned.add(pgid);
      report({ kind: "group-stop", pgid, remaining, unreaped });
      assert.equal(remaining + unreaped, 0);
    }
    const privateEnv = { ...env, TODO_PORT: "0", TODO_DB: database };
    const lease = await openControlLease(root, privateEnv, groupEvidence);
    let profileHash = "";
    let port = 0;
    try {
      profileHash = digest(lease.profile);
      assert.equal(
        profileHash,
        "7f34755b080e2be71cfbb2bdbff45f4dedc7ff5790ff22c1bebbdd83a9044ac7",
      );
      report({
        kind: "scratch",
        root,
        database,
        profileHash,
        boundary:
          "§5; private HOME, DB and userData; memory credentials and clipboard",
      });
      const sandbox = [sandboxExec, "-f", lease.profile] as const;
      const preflight = JSON.parse(lease.config) as {
        command: string;
        args: string[];
      };
      const controls = await runGroup(
        [...sandbox, preflight.command, ...preflight.args],
        {
          cwd: root,
          env: privateEnv,
          timeoutMs: 15_000,
          signal,
          evidence: groupEvidence,
        },
      );
      report({ kind: "server-controls", ...controls });
      assert.equal(controls.exitCode, 0);
      assert.match(
        controls.stdout,
        /direct: reserved port EPERM, external EPERM, ephemeral connected, protected marker path resolution EPERM/u,
      );
      assert.match(controls.stdout, /inherited: all four controls reproduced/u);

      const predicate =
        'process == "SecurityAgent" OR (eventMessage CONTAINS[c] "keychain" AND eventMessage CONTAINS[c] "notification")';
      const watch = startGroup(
        [
          "/usr/bin/log",
          "stream",
          "--level",
          "info",
          "--style",
          "compact",
          "--predicate",
          predicate,
        ],
        {
          cwd: root,
          env,
        },
      );
      assert.ok(watch.pgid);
      owned.add(watch.pgid);
      const tables = new Map<string, ReturnType<typeof readProcessTable>>();
      const classify = () =>
        watchMatches({ stdout: watch.stdout, owned, tables });
      const voided = () => !watch.running || classify().notification;
      let service: ReturnType<typeof startGroup> | undefined;
      let caller: ReturnType<typeof startGroup> | undefined;
      const driverOutput: Buffer[] = [];
      const saveLogs = (name: string, child: ReturnType<typeof startGroup>) => {
        const raw = child.readBytes();
        if (name === "driver") raw.stdoutBytes = Buffer.concat(driverOutput);
        for (const bytes of [raw.stdoutBytes, raw.stderrBytes]) {
          const text = bytes.toString("utf8");
          assert.ok(!text.includes(passphrase));
          assert.doesNotMatch(text, /(?:ses|tok)_[\da-f]{64}/u);
        }
        write(`${name}.stdout`, raw.stdoutBytes);
        write(`${name}.stderr`, raw.stderrBytes);
      };
      try {
        await waitFor(
          () =>
            watch.stdout.includes("Filtering the log data") || !watch.running,
          AbortSignal.any([signal, AbortSignal.timeout(5000)]),
        );
        await withFinalKeychainWatch({
          async use() {
            assert.equal(voided(), false);
            report({ kind: "watch-armed", pgid: watch.pgid, predicate });
            verifyDigest(lease.profile, profileHash);
            const serverProcess = startGroup([...sandbox, server], {
              cwd: root,
              env: privateEnv,
            });
            service = serverProcess;
            assert.ok(service.pgid);
            owned.add(service.pgid);
            await waitFor(
              () =>
                serverProcess.stdout.includes('"state":"ready"') ||
                !serverProcess.running ||
                voided(),
              AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
            );
            assert.ok(service.running && !voided(), service.stderr);
            const ready = JSON.parse(service.stdout.split("\n")[0] ?? "");
            assert.equal(ready.build, source);
            port = ready.port;
            assert.equal(loopbackPort(service.pgid), port);
            assert.equal(processText(service.pgid, "comm="), server);
            const handles = spawnSync(
              "/usr/sbin/lsof",
              ["-nP", "-a", "-p", String(service.pgid), "-Fn", database],
              {
                encoding: "utf8",
                timeout: 2000,
              },
            );
            assert.equal(handles.status, 0, handles.stderr);
            assert.ok(handles.stdout.split("\n").includes(`n${database}`));
            report({
              kind: "server-ready",
              pid: service.pgid,
              requestedPort: 0,
              ...ready,
              databaseHandles: handles.stdout,
            });
            // Stage only the CLI. A failed discovery cannot spawn another server from this directory.
            const stagedCli = join(root, "todo");
            copyFileSync(cli, stagedCli);
            verifyDigest(stagedCli, frozen.cli);
            const init = await runGroup(
              [
                ...sandbox,
                stagedCli,
                "init",
                "--profile",
                profileName,
                "--password-stdin",
                "--format",
                "json",
              ],
              {
                cwd: root,
                env: privateEnv,
                stdin: `${passphrase}\n`,
                timeoutMs: 8000,
                signal,
                evidence: groupEvidence,
              },
            );
            assert.ok(
              !init.stdout.includes(passphrase) &&
                !init.stderr.includes(passphrase),
            );
            report({ kind: "cli-init", ...init });
            assert.equal(init.exitCode, 0, init.stderr);
            assert.equal(JSON.parse(init.stdout).status, "initialized");
            assert.deepEqual(identity(), frozen);
            assert.equal(voided(), false);
            if (!preflightOnly)
              assert.equal(quiet("before-caller"), initialFront);
            const argv = [
              ...sandbox,
              node,
              driver,
              runtime,
              app,
              fixture,
              batchesArg,
              repetitionsArg,
              ...(preflightOnly ? ["--replay-preflight"] : []),
            ] as const;
            report({
              kind: "driver-launch",
              argv,
              fixture,
              batchesArg,
              repetitionsArg,
              signalBoundMs: 240_000,
            });
            const driverProcess = startGroup(argv, {
              cwd: root,
              env: {
                ...privateEnv,
                CFFIXED_USER_HOME: env.HOME,
                TODO_ELECTRON_CONTROLS: lease.config,
                TODO_ELECTRON_SCRATCH_PORT: String(port),
              },
              streamStdin: true,
              streamStdout: true,
            });
            caller = driverProcess;
            assert.ok(caller.pgid);
            owned.add(caller.pgid);
            caller.stdinStream?.write(`${passphrase}\n`);
            const failed = () => !driverProcess.running || voided();
            const startingRecords = new Map<string, string>();
            const seen = (kind: string) => startingRecords.get(kind);
            let next = 0;
            let buffer = "";
            const decoder = new StringDecoder("utf8");
            const incoming = (chunk: Buffer) => {
              driverOutput.push(chunk);
              try {
                buffer += decoder.write(chunk);
                const end = buffer.lastIndexOf("\n");
                if (end < 0) return;
                const fresh = buffer.slice(0, end);
                buffer = buffer.slice(end + 1);
                for (const line of fresh.split("\n")) {
                  const kind = /^\{"kind":"([^"]+)"/u.exec(line)?.[1];
                  if (kind === "batch-end") {
                    const record = JSON.parse(line);
                    snapshot(`batch-${record.batch}-end`);
                    assert.equal(
                      quiet(`batch-${record.batch}-end`),
                      initialFront,
                    );
                  } else if (kind === "batch-request") {
                    if (voided()) return;
                    const record = JSON.parse(line);
                    assert.equal(record.batch, next++);
                    guard(`batch-${record.batch}`);
                    snapshot(`batch-${record.batch}-start`);
                    assert.equal(
                      quiet(`batch-${record.batch}-start`),
                      initialFront,
                    );
                    driverProcess.stdinStream?.write(`batch ${record.batch}\n`);
                  } else if (
                    kind &&
                    [
                      "electron-main-controls",
                      "renderer-loaded",
                      "renderer-bench-finished",
                      "committed-readback",
                    ].includes(kind)
                  ) {
                    startingRecords.set(kind, line);
                  }
                }
              } catch (error) {
                controller.abort(error);
              }
            };
            driverProcess.stdoutStream?.on("data", incoming);
            if (preflightOnly) {
              const status = await untilAborted(
                signal,
                () => driverProcess.exited,
              );
              report({ kind: "preflight-exit", ...status });
              assert.equal(status.exitCode, 0, driverProcess.stderr);
              return;
            }
            await waitFor(
              () => !!seen("electron-main-controls") || failed(),
              AbortSignal.any([signal, AbortSignal.timeout(70_000)]),
            );
            assert.ok(
              !failed() && seen("electron-main-controls"),
              caller.stderr,
            );
            const observed = JSON.parse(seen("electron-main-controls") ?? "");
            assert.equal(processText(observed.pid, "comm="), runtime);
            assert.equal(
              Number(processText(observed.pid, "pgid=")),
              caller.pgid,
            );
            assert.equal(observed.home, env.HOME);
            assert.equal(observed.userData, join(env.HOME, "user-data"));
            assert.equal(observed.port, port);
            assert.match(
              observed.controls,
              /inherited: all four controls reproduced/u,
            );
            report({ kind: "outside-control-lease", ...(await lease.close()) });
            await waitFor(
              () => !!seen("renderer-loaded") || failed(),
              AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
            );
            assert.ok(!failed() && seen("renderer-loaded"), caller.stderr);
            caller.stdinStream?.write("go\n");
            {
              await waitFor(failed, signal);
              assert.equal(voided(), false);
              const status = await untilAborted(
                signal,
                () => driverProcess.exited,
              );
              report({ kind: "caller-exit", ...status });
              assert.equal(status.exitCode, 0, caller.stderr);
              assert.equal(next, Number(batchesArg) + 1);
              assert.ok(
                seen("renderer-bench-finished") && seen("committed-readback"),
              );
              assert.ok(
                !readdirSync(observed.userData).some((file) =>
                  file.startsWith("credential-"),
                ),
              );
            }
          },
          async drain() {
            await withCleanup(
              async () => {
                if (caller) {
                  await protectScratch(root, () =>
                    stopGroup(caller?.pgid, groupEvidence),
                  );
                  report({ kind: "caller-drain", ...(await caller.exited) });
                  saveLogs("driver", caller);
                }
              },
              async () => {
                if (service?.running && service.pgid) {
                  const exited = service.exited;
                  try {
                    process.kill(service.pgid, "SIGTERM");
                  } catch (error) {
                    if (service.running) throw error;
                  }
                  await untilAborted(
                    AbortSignal.timeout(5000),
                    () => exited,
                  ).catch(() => undefined);
                }
                if (service) {
                  await protectScratch(root, () =>
                    stopGroup(service?.pgid, groupEvidence),
                  );
                  report({ kind: "server-exit", ...(await service.exited) });
                  saveLogs("server", service);
                }
              },
              async () => {
                const dir = join(env.HOME, "diagnostic-recordings");
                if (existsSync(dir)) {
                  for (const file of [
                    "recordings.db",
                    "recordings.db-wal",
                    "recordings.db-shm",
                  ]) {
                    const path = join(dir, file);
                    if (existsSync(path)) {
                      const saved = join(out, file);
                      copyFileSync(path, saved);
                      report({
                        kind: "recording",
                        file,
                        bytes: lstatSync(saved).size,
                        sha256: digest(saved),
                      });
                    }
                  }
                }
              },
            );
            await delay(250);
          },
          snapshot: () => ({
            notification: classify().notification,
            running: watch.running,
          }),
          onFinal(final) {
            const { matches, excluded } = classify();
            report({
              kind: "watch-final",
              ...final,
              matches,
              excluded,
              voidCount: matches.length - excluded.length,
            });
          },
        });
      } finally {
        await stopGroup(watch.pgid, groupEvidence);
        saveLogs("watch", watch);
      }
    } finally {
      await withCleanup(
        () => lease.close().then(() => undefined),
        () =>
          protectScratch(root, () => {
            for (const pgid of groups)
              report({
                kind: "outside-group-empty",
                ...requireEmptyGroup(pgid),
              });
            if (port) {
              requireReleasedListener(port);
              report({ kind: "outside-listener-released", port, lsofExit: 1 });
            }
          }),
        () => {
          if (profileHash) verifyDigest(lease.profile, profileHash);
          assert.deepEqual(packageFiles(join(app, "dist")), frozen.dist);
          assert.equal(
            readFileSync(join(app, "package.json"), "utf8"),
            appPackage,
          );
          assert.equal(readFileSync(shell, "utf8"), inactiveEntry);
          assert.deepEqual(identity(), frozen);
          report({ kind: "manifest-verified", sha256: digest(manifest) });
        },
      );
    }
  });
} finally {
  snapshot("native-end");
  try {
    if (!preflightOnly) assert.equal(quiet("native-end"), initialFront);
  } finally {
    report({
      kind: "scratch-census",
      root: scratchRoot,
      absent: !existsSync(scratchRoot),
    });
  }
}

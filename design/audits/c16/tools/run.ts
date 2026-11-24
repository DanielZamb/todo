import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  cpSync, existsSync, lstatSync, mkdirSync, realpathSync, writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { openControlLease, waitFor } from "../../../../harness/scripts/electron/control-lease.ts";
import { benchInterval } from "../../../../harness/scripts/electron/m4-9/interval.ts";
import { readProcessTable, watchMatches } from "../../../../harness/scripts/electron/keychain-attribution.ts";
import { withFinalKeychainWatch } from "../../../../harness/scripts/electron/keychain-watch.ts";
import { packageFiles } from "../../../../harness/scripts/electron/rewrite-task-package.ts";
import { withCleanup } from "../../../../harness/src/cleanup-error.mjs";
import { sandboxExec } from "../../../../harness/src/isolation.ts";
import { loopbackPort } from "../../../../harness/src/listener.ts";
import { runGroup, startGroup, stopGroup, untilAborted } from "../../../../harness/src/process-group.ts";
import { digest } from "../../../../harness/src/rewrite/build.ts";
import { decodeControls } from "../../../../harness/src/rewrite/launcher.ts";
import { processText, requireEmptyGroup, requireReleasedListener } from "../../../../harness/src/rewrite/process-evidence.ts";
import { protectScratch, withScratch } from "../../../../harness/src/scratch.ts";
import { dependencyServiceControl, historyServiceControl } from "./service-control.ts";

const [side = "", runtimeArg = "", dist = "", cli = "", server = "", driver = "", evidence = "", day = "", ...appearances] = process.argv.slice(2);
assert.ok(side === "candidate" || side === "rewrite" || side === "held");
assert.ok(runtimeArg && dist && cli && server && driver && evidence && day);
assert.ok([runtimeArg, dist, cli, server, driver, evidence].every(isAbsolute));
assert.ok(/^\d{4}-\d\d-\d\d$/u.test(day));
assert.ok(appearances.length > 0 && appearances.every((key) => /^(wide|compact)-(light|dark)(-(conflict|series-conflict|series|planning|secondary|history-state|dependency-states))?$/u.test(key)));
const candidate = side === "candidate";
const runtime = realpathSync(runtimeArg);
const node = Bun.which("node") ?? "";
assert.ok(node);
const workspace = realpathSync(process.cwd());
assert.equal(lstatSync(evidence).mode & 0o077, 0);
const commits = {
  candidate: "1a4448eb9838989ac479eebe89021cf29548bdf0",
  rewrite: "166e900ae7624f2c4c62d16f265e3cf2f9588323",
  held: "56722c3197155c9c6c63052d7eac8a624ec70c2b",
};
// The rewrite is audited at the commit it was built from (the server reports it as its build id); the default is the baseline.
const override = side === "rewrite" ? process.env.AUDIT_REWRITE_BUILD : undefined;
assert.ok(override === undefined || /^[0-9a-f]{40}$/u.test(override));
const build = override ?? commits[side];
const report = (record: object) => console.log(JSON.stringify(record));
const { guard, quiet } = benchInterval(workspace, report);
const dates = () => execFileSync("/bin/date", ["-Iseconds"], { encoding: "utf8", timeout: 1000 }).trim();
function controlsReleased() {
  const probe = spawnSync("/usr/sbin/lsof", ["-nP", "-iTCP:14310", "-sTCP:LISTEN"], {
    encoding: "utf8", timeout: 2000,
  });
  assert.equal(probe.status, 1);
  assert.equal(probe.stdout + probe.stderr, "");
}
const runtimeHash = digest(runtime);
assert.equal(runtimeHash, "113960c9bbaeb4c45e9d7080b2f94135a4b3c2cc285de312fb337fb834e3c34c");
const frozen = {
  kind: "build",
  side, build, runtimeHash, browserVersion: "44.9.3",
  cli: digest(cli), server: digest(server), driver: digest(driver),
  supervisor: digest(import.meta.path),
  fixture: digest(join(import.meta.dir, "fixture.json")), dist: packageFiles(dist),
  ...(candidate ? {} : { engine: digest(join(server, "../libtodo-sqlite3.dylib")) }),
};
report(frozen);
guard("native-start");
controlsReleased();
const before = quiet("native-start");
report({ kind: "native-start", side, at: dates() });

const end = new AbortController();
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.once(name, () => end.abort(new Error(name)));
const signal = AbortSignal.any([AbortSignal.timeout(214_000), end.signal]);
const groups = new Set<number>();
const ports = new Set<number>();
const roots: string[] = [];
const groupEvidence = (pgid: number, remaining: number, unreaped: number) => {
  groups.add(pgid);
  report({ kind: "group-stop", pgid, remaining, unreaped });
  assert.equal(remaining + unreaped, 0);
};
const signer = execFileSync("/usr/bin/lsappinfo", ["info", "-only", "bundleID", "-only", "pid", before], { encoding: "utf8", timeout: 2000 });
const predicate = 'process == "SecurityAgent" OR (eventMessage CONTAINS[c] "keychain" AND eventMessage CONTAINS[c] "notification")';
const watch = startGroup(
  ["/usr/bin/log", "stream", "--level", "info", "--style", "compact", "--predicate", predicate],
  { cwd: workspace, env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", TMPDIR: execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], { encoding: "utf8" }).trim() } },
);
assert.ok(watch.pgid);
const processView = readProcessTable().get(process.pid);
assert.ok(processView);
const owned = new Set([process.pid, processView.pgid, watch.pgid]);
const tables = new Map<string, ReturnType<typeof readProcessTable>>();
const classify = () => watchMatches({ stdout: watch.stdout, owned, tables });
const voided = () => classify().notification || !watch.running;

class CallerExit extends Error {}

async function appearance(key: string) {
  await withScratch("p1", async (root, baseEnv) => {
    roots.push(root);
    const app = join(root, "app");
    const out = join(evidence, "png");
    const database = join(baseEnv.HOME, "t.db");
    const userData = join(root, "todo-s01-verify-user-data");
    const env = {
      ...baseEnv, CFFIXED_USER_HOME: baseEnv.HOME, TZ: "America/Bogota",
      TODO_PORT: "0", TODO_DB: database,
    };
    const passphrase = randomUUID();
    if (candidate) mkdirSync(userData, { mode: 0o700 });
    const lease = await openControlLease(root, env, groupEvidence);
    const sandbox = [sandboxExec, "-f", lease.profile] as const;
    let service: ReturnType<typeof startGroup> | undefined;
    let caller: ReturnType<typeof startGroup> | undefined;
    let stateControl: ReturnType<typeof historyServiceControl> | undefined;
    await withCleanup(async () => {
      const control = decodeControls(JSON.parse(lease.config));
      const results = await runGroup([...sandbox, control.command, ...control.args], {
        cwd: root, env, signal, timeoutMs: 15_000, evidence: groupEvidence,
      });
      assert.equal(results.exitCode, 0, results.stderr);
      assert.match(results.stdout, /inherited: all four controls reproduced/u);
      report({ kind: "server-controls", key, sha256: digest(lease.profile), stdout: results.stdout });
      const init = async (name: string, password?: string) => {
        const result = await runGroup(
          [...sandbox, cli, "init", "--profile", name, "--format", "json", ...(password ? ["--password-stdin"] : [])],
          { cwd: root, env, signal, timeoutMs: 7500, evidence: groupEvidence, ...(password && { stdin: `${password}\n` }) },
        );
        report({ kind: "fixture-init", name, exitCode: result.exitCode, stderr: result.stderr });
        assert.equal(result.exitCode, 0, result.stderr);
        assert.equal(JSON.parse(result.stdout).status, "initialized");
      };
      if (candidate) {
        await init("work", passphrase);
        await init("personal");
      }
      service = startGroup([...sandbox, server], { cwd: root, env });
      assert.ok(service.pgid);
      const serverGroup = service.pgid;
      groups.add(serverGroup);
      owned.add(serverGroup);
      let port: number | undefined;
      await waitFor(() => {
        if (voided() || !service?.running) throw new Error(`Scratch server stopped: ${service?.stderr}`);
        port = loopbackPort(serverGroup);
        return Boolean(port);
      }, AbortSignal.any([signal, AbortSignal.timeout(7000)]));
      assert.ok(port);
      ports.add(port);
      assert.equal(processText(serverGroup, "comm="), server);
      const handles = execFileSync("/usr/sbin/lsof", ["-nP", "-a", "-p", String(serverGroup), "-Fn", database], { encoding: "utf8", timeout: 1500 });
      assert.ok(handles.split("\n").includes(`n${database}`));
      report({ kind: "owned-server", key, pid: serverGroup, port, root });
      if (!candidate) {
        await init("Work", passphrase);
        await init("Personal");
        assert.ok(service.stdout.includes(`"build":"${build}"`));
      }
      mkdirSync(app, { mode: 0o700 });
      cpSync(dist, join(app, "dist"), { recursive: true });
      assert.deepEqual(packageFiles(join(app, "dist")), frozen.dist);
      const stub = candidate
        ? 'import "./dist/verification/write-host.mjs";'
        : `const {BrowserWindow} = require("electron");
BrowserWindow.prototype.show = function () {
  if (this.isVisible()) throw new Error("Native audit window became visible");
  console.log(JSON.stringify({kind:"non-showing-window",visible:false}));
};
require("./dist/desktop/main.cjs");`;
      const entry = candidate ? "scratch.mjs" : "scratch.cjs";
      writeFileSync(join(app, entry), stub, { mode: 0o600 });
      writeFileSync(join(app, "package.json"), JSON.stringify({ name: "todo-audit-scratch", main: entry }), { mode: 0o600 });
      const [layout, theme, ...sceneParts] = key.split("-");
      const scene = sceneParts.join("-") || "ordinary";
      assert.ok(!voided());
      assert.equal(quiet(`before-${key}`), before);
      const started = startGroup(
        [...sandbox, node, driver, side, runtime, app, out, day, layout ?? "", theme ?? "", scene],
        { cwd: root, env: {
          ...env,
          TODO_ELECTRON_CONTROLS: lease.config, TODO_ELECTRON_SCRATCH_PORT: String(port),
          TODO_ELECTRON_VERIFY_HOST: "1", TODO_ELECTRON_DATA: userData,
          TODO_AUDIT_THEME: theme ?? "light", TODO_SERVER_URL: `http://127.0.0.1:${port}`,
        }, stdin: JSON.stringify({ passphrase, port, build }) },
      );
      caller = started;
      assert.ok(caller.pgid);
      const callerGroup = caller.pgid;
      groups.add(callerGroup);
      owned.add(callerGroup);
      let controlLine: string | undefined;
      await waitFor(() => {
        controlLine = started.stdout.split("\n").find((line) => line.includes('"kind":"electron-main-controls"'));
        return Boolean(controlLine) || !started.running || voided();
      }, AbortSignal.any([signal, AbortSignal.timeout(60_000)]));
      assert.ok(controlLine && !voided(), started.stderr);
      const native = JSON.parse(controlLine);
      assert.equal(Number(processText(native.nativePid, "pgid=")), callerGroup);
      assert.equal(processText(native.nativePid, "comm="), runtime);
      assert.match(native.controls, /inherited: all four controls reproduced/u);
      report({ kind: "outside-control", key, ...(await lease.close()) });
      if (scene === "history-state") {
        stateControl = historyServiceControl({ root, port, server, service, caller: started, signal, voided, report });
        await stateControl.drive();
      }
      if (scene === "dependency-states") {
        stateControl = dependencyServiceControl({ root, port, server, service, caller: started, signal, voided, report });
        await stateControl.drive();
      }
      await waitFor(() => !started.running || voided(), signal);
      assert.ok(!voided());
      const outcome = await untilAborted(signal, () => started.exited);
      report({ kind: "caller-exit", key, ...outcome });
      if (outcome.exitCode !== 0) throw new CallerExit(`${key}: Driver exit ${outcome.exitCode ?? outcome.signal}
${started.stderr}`);
      assert.ok(started.stdout.includes('"kind":"capture"'));
      assert.equal(quiet(`after-${key}`), before);
    }, async () => {
      if (caller) {
        const status = caller.status;
        await protectScratch(root, () => stopGroup(caller?.pgid, groupEvidence));
        const logs = caller.readBytes();
        assert.ok(!logs.stdoutBytes.includes(passphrase) && !logs.stderrBytes.includes(passphrase));
        writeFileSync(join(evidence, `${key}.jsonl`), logs.stdoutBytes, { mode: 0o600, flag: "wx" });
        writeFileSync(join(evidence, `${key}.stderr`), logs.stderrBytes, { mode: 0o600, flag: "wx" });
        report({ kind: "caller-drain", key, status });
      }
    }, async () => {
      if (service) {
        stateControl?.resumeForCleanup();
        await protectScratch(root, () => stopGroup(service?.pgid, groupEvidence));
        const exit = await service.exited;
        report({ kind: "server-drain", key, ...exit });
      }
    }, () => lease.close());
  });
}

try {
  await waitFor(() => watch.stdout.includes("Filtering the log data") || !watch.running, AbortSignal.any([signal, AbortSignal.timeout(5000)]));
  await withFinalKeychainWatch({
    async use() {
      assert.ok(!voided());
      report({ kind: "watch-armed", pgid: watch.pgid, predicate });
      const failures: CallerExit[] = [];
      for (const key of appearances) {
        signal.throwIfAborted();
        assert.ok(!voided());
        try {
          await appearance(key);
        } catch (error) {
          if (!(error instanceof CallerExit)) throw error;
          failures.push(error);
        }
      }
      if (failures.length) throw new AggregateError(failures, "One or more capture callers failed");
    },
    async drain() { await delay(350); },
    snapshot: () => ({ notification: classify().notification, running: watch.running }),
    onFinal(final) {
      const { matches, excluded } = classify();
      report({ kind: "keychain-watch", ...final, matches, excluded,
        matchCount: matches.length, excludedCount: excluded.length, voidCount: matches.length - excluded.length });
    },
  });
} finally {
  await stopGroup(watch.pgid, groupEvidence);
  const census = [...groups].map(requireEmptyGroup);
  for (const port of ports) requireReleasedListener(port);
  for (const root of roots) assert.ok(!existsSync(root), `Run root remains at ${root}`);
  controlsReleased();
  const after = quiet("native-end");
  assert.equal(after, before);
  assert.equal(execFileSync("/usr/bin/lsappinfo", ["info", "-only", "bundleID", "-only", "pid", after], { encoding: "utf8", timeout: 2000 }), signer);
  report({ kind: "native-end", side, at: dates(), census, closedPorts: [...ports], goneRoots: roots });
}

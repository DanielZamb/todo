import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Schema } from "effect";
import { openControlLease } from "../../scripts/electron/control-lease.ts";
import { validateCliArgs } from "../candidate15-cli.ts";
import { requestCandidate15 } from "../candidate15-request.ts";
import { withCleanup } from "../cleanup-error.mjs";
import type { CliSession } from "../cli/driver.ts";
import {
  launchIdentity,
  ownsGroup,
  stopDetachedGroups,
} from "../cli/owned-groups.ts";
import type { HttpSession } from "../http/driver.ts";
import { sandboxExec } from "../isolation.ts";
import { loopbackPort } from "../listener.ts";
import { PendingOperations } from "../pending-operations.ts";
import {
  type GroupEvidence,
  runGroupBytes,
  startGroup,
  stopGroup,
  untilAborted,
} from "../process-group.ts";
import { isCleanupFailure, protectScratch, withScratch } from "../scratch.ts";
import { restartableServer, type ServerRestart } from "../server-restart.ts";
import type { SseOpen, SseOptions } from "../sse/connection.ts";
import { type RewriteBuild, verifyDigest } from "./build.ts";
import { readRewriteHealth } from "./health.ts";
import { decodeControls, stageLauncher } from "./launcher.ts";
import {
  processText,
  requireEmptyGroup,
  requireReleasedListener,
} from "./process-evidence.ts";
import { openRewriteSse } from "./sse.ts";

const readyLine = Schema.decodeUnknownSync(
  Schema.Struct({
    name: Schema.Literal("todo-server"),
    state: Schema.Literal("ready"),
    port: Schema.Int,
    build: Schema.String,
    engine: Schema.Json,
  }),
);

export type RewriteStorePrep = (context: {
  readonly root: string;
  readonly home: string;
  readonly database: string;
  readonly env: Record<string, string>;
  readonly signal: AbortSignal;
}) => Promise<void> | void;

type Options = {
  build: RewriteBuild;
  profileName: string;
  passphrase: string;
  initPassphrase?: boolean;
  prepareStore?: RewriteStorePrep;
  signal: AbortSignal;
  report: (event: object) => void;
};
type Health = Awaited<ReturnType<typeof readRewriteHealth>>;
export type RewriteSession = ServerRestart &
  CliSession &
  HttpSession & {
    readonly root: string;
    readonly env: Record<string, string>;
    readonly database: string;
    readonly serverPid: number;
    readonly signal: AbortSignal;
    readonly port: number;
    readonly health: Health;
    readonly version: string;
    readonly profile: string;
    readonly groupEvidence: GroupEvidence;
    openSse(path: string, options?: SseOptions): Promise<SseOpen>;
  };

const controlsPassed = (output: string) => {
  assert.match(
    output,
    /direct: reserved port EPERM, external EPERM, ephemeral connected, protected marker path resolution EPERM/u,
  );
  assert.match(output, /inherited: all four controls reproduced/u);
};

async function waitFor<T>(read: () => T | undefined, signal: AbortSignal) {
  let value = read();
  while (value === undefined) {
    signal.throwIfAborted();
    await delay(20, undefined, { signal });
    value = read();
  }
  return value;
}

export function withRewriteSession<A>(
  options: Options,
  use: (session: RewriteSession) => Promise<A>,
): Promise<A> {
  return runColdStart(options, { kind: "normal", use });
}

export function runInterruptedRewrite(options: Options) {
  return runColdStart(options, {
    kind: "interrupt",
    use: async () => undefined,
  });
}

async function runColdStart<A>(
  {
    build,
    profileName,
    passphrase,
    initPassphrase = true,
    prepareStore,
    signal,
    report,
  }: Options,
  mode:
    | { kind: "normal"; use(session: RewriteSession): Promise<A> }
    | { kind: "interrupt"; use(): Promise<A> },
): Promise<A> {
  const groups = new Set<number>();
  const ports = new Set<number>();
  let scratchRoot = "";
  const groupEvidence: GroupEvidence = (pgid, remaining, unreaped) => {
    groups.add(pgid);
    report({ kind: "group-stop", pgid, remaining, unreaped });
  };
  const value = await withScratch("m48", async (root, env, cleanup) => {
    scratchRoot = root;
    const database = join(env.HOME, "t.db");
    assert.ok(Buffer.byteLength(`${database}.sock`) < 104);
    const end = new AbortController();
    const active = AbortSignal.any([signal, end.signal]);
    const pending = new PendingOperations();
    const sseCleanup = new PendingOperations();
    let finishRestart: (() => Promise<void>) | undefined;
    const launches: ReturnType<typeof launchIdentity>[] = [];
    const lease = await openControlLease(
      root,
      env,
      groupEvidence,
      "outside-cli",
    );
    return withCleanup(
      async () => {
        const profile = lease.profile;
        const controls = decodeControls(JSON.parse(lease.config));
        const preflight = await runGroupBytes(
          [sandboxExec, "-f", profile, controls.command, ...controls.args],
          {
            cwd: root,
            env,
            timeoutMs: 15_000,
            signal: active,
            evidence: groupEvidence,
          },
        );
        assert.equal(preflight.exitCode, 0, preflight.stderrBytes.toString());
        controlsPassed(preflight.stdoutBytes.toString());
        report({
          kind: "preflight-controls",
          stdout: preflight.stdoutBytes.toString(),
        });
        const staged = stageLauncher({
          build,
          root,
          home: env.HOME,
          database,
          config: lease.config,
        });
        const cliEnv = { ...env, TODO_DB: database, TODO_PORT: "0" };
        assert.equal(existsSync(database), false);
        assert.equal(existsSync(`${database}.sock`), false);
        if (!initPassphrase) {
          assert.equal(
            mode.kind,
            "normal",
            "Pre-seeded rewrite sessions do not support interrupted cold init",
          );
          assert.ok(
            prepareStore !== undefined,
            "initPassphrase: false requires prepareStore",
          );
        }
        if (prepareStore) {
          await prepareStore({
            root,
            home: env.HOME,
            database,
            env: cliEnv,
            signal: active,
          });
          active.throwIfAborted();
          assert.equal(existsSync(`${database}.sock`), false);
          report({
            kind: "store-prepared",
            database,
            exists: existsSync(database),
          });
        }
        if (!initPassphrase) {
          assert.ok(
            existsSync(database),
            "initPassphrase: false requires prepareStore to create database",
          );
        }
        const launch = launchIdentity(cleanup, 0);
        launches.push(launch);
        const startup = AbortSignal.any([active, AbortSignal.timeout(8_000)]);
        const waitBarrier = (
          processChild: ReturnType<typeof startGroup>,
          earlyMessage: string,
        ) =>
          waitFor(() => {
            assert.ok(
              processChild.running,
              `${earlyMessage} (${processChild.status}): ${processChild.stdout} ${processChild.stderr}`,
            );
            if (!existsSync(staged.barrier)) return undefined;
            const pid = Number(readFileSync(staged.barrier, "utf8").trim());
            return pid > 1 ? pid : undefined;
          }, startup);
        const verifyListener = async (
          barrier: number,
          ready: ReturnType<typeof readyLine>,
          identity: typeof launch,
        ) => {
          assert.equal(ready.build, build.source);
          assert.equal(processText(barrier, "comm="), build.server);
          assert.equal(loopbackPort(barrier), ready.port);
          assert.ok(await ownsGroup(identity, barrier));
          ports.add(ready.port);
          const databaseHandles = execFileSync(
            "/usr/sbin/lsof",
            ["-nP", "-a", "-p", String(barrier), "-Fn", database],
            { encoding: "utf8", timeout: 1500 },
          );
          assert.ok(databaseHandles.split("\n").includes(`n${database}`));
        };
        const finishServerStartup = async (
          barrier: number,
          serverChild?: ReturnType<typeof startGroup>,
        ) => {
          writeFileSync(staged.release, "", { flag: "wx", mode: 0o600 });
          const ready = await waitFor(() => {
            if (serverChild) {
              const serverLog = existsSync(staged.log)
                ? readFileSync(staged.log, "utf8")
                : "";
              assert.ok(
                serverChild.running,
                `Pre-seeded server exited early (${serverChild.status}): ${serverChild.stdout} ${serverChild.stderr} ${serverLog}`,
              );
            }
            if (!existsSync(staged.log)) return undefined;
            const log = readFileSync(staged.log, "utf8");
            if (!log.includes("\n")) return undefined;
            return readyLine(JSON.parse(log.split("\n")[0] ?? ""));
          }, startup);
          await verifyListener(barrier, ready, launch);
          const inherited = readFileSync(staged.controls, "utf8");
          controlsPassed(inherited);
          report({
            kind: "verified-exec",
            pid: barrier,
            pgid: barrier,
            home: env.HOME,
            database,
            requestedPort: 0,
            ...ready,
            controls: inherited,
            sha256: build.sha256,
          });
          report({ kind: "outside-control", ...(await lease.close()) });
          return { serverPid: barrier, port: ready.port };
        };
        const connectTransport = async (listener: {
          serverPid: number;
          port: number;
        }) => {
          function assertOwned() {
            active.throwIfAborted();
            assert.equal(loopbackPort(listener.serverPid), listener.port);
            assert.equal(
              processText(listener.serverPid, "comm="),
              build.server,
            );
          }
          const request: HttpSession["request"] = (path, options) => {
            assertOwned();
            return pending.track(
              requestCandidate15({
                root,
                env,
                profile,
                port: listener.port,
                path,
                options,
                signal: active,
                evidence: groupEvidence,
              }),
              isCleanupFailure,
            );
          };
          const streams = new AbortController();
          const openSse: RewriteSession["openSse"] = (path, options) => {
            assertOwned();
            return openRewriteSse(
              {
                root,
                env,
                profile,
                port: listener.port,
                signal: AbortSignal.any([active, streams.signal]),
                evidence: groupEvidence,
                trackCleanup(closed) {
                  sseCleanup.track(closed, () => true);
                },
              },
              path,
              options,
            );
          };
          const response = await request("/health");
          const health = await readRewriteHealth(response, build);
          report({
            kind: "http-health",
            status: response.status,
            major: health.contract_major,
            ...health,
          });
          return {
            ...listener,
            assertOwned,
            request,
            openSse,
            health,
            closeStreams: () => streams.abort(),
          };
        };
        const startDirectServer = async () => {
          let serverChild: ReturnType<typeof startGroup>;
          try {
            serverChild = startGroup(
              [sandboxExec, "-f", profile, join(root, "todo-server")],
              {
                cwd: root,
                env: cliEnv,
                launchFd: launch.fd,
              },
            );
          } finally {
            launch.close();
          }
          const serverPid = serverChild.pgid;
          assert.ok(serverPid);
          groups.add(serverPid);
          const barrier = await waitBarrier(
            serverChild,
            "Pre-seeded server launcher exited early",
          );
          assert.equal(barrier, serverPid);
          report({
            kind: "server-process",
            pid: barrier,
            pgid: barrier,
            mode: "preseeded",
          });
          const listener = await finishServerStartup(barrier, serverChild);
          return await connectTransport(listener);
        };
        const startColdInit = async () => {
          const command = [
            "init",
            "--profile",
            profileName,
            "--password-stdin",
            "--format",
            "json",
          ];
          let child: ReturnType<typeof startGroup>;
          try {
            child = startGroup(
              [sandboxExec, "-f", profile, staged.cli, ...command],
              {
                cwd: root,
                env: cliEnv,
                stdin: `${passphrase}\n`,
                launchFd: launch.fd,
              },
            );
          } finally {
            launch.close();
          }
          const cliPid = child.pgid;
          assert.ok(cliPid);
          groups.add(cliPid);
          return withCleanup(
            async () => {
              const barrier = await waitBarrier(
                child,
                "Cold init exited early",
              );
              assert.notEqual(barrier, cliPid);
              groups.add(barrier);
              if (mode.kind === "interrupt") {
                assert.ok(child.running && (await ownsGroup(launch, cliPid)));
                process.kill(-cliPid, "SIGSTOP");
                await waitFor(
                  () =>
                    processText(cliPid, "state=").startsWith("T") || undefined,
                  startup,
                );
              }
              assert.equal(processText(cliPid, "comm="), staged.cli);
              report({
                kind: "cli-process",
                pid: cliPid,
                pgid: cliPid,
                command,
                mode: mode.kind,
              });
              const listener = await finishServerStartup(barrier);
              const transport = await connectTransport(listener);
              if (mode.kind === "interrupt") {
                const state = processText(cliPid, "state=");
                assert.ok(child.running && state.startsWith("T"));
                assert.equal(child.stdout, "");
                assert.ok(await ownsGroup(launch, cliPid));
                report({
                  kind: "mid-command",
                  pid: cliPid,
                  pgid: cliPid,
                  state,
                  stdoutBytes: 0,
                  serverPid: listener.serverPid,
                  port: listener.port,
                  signal: "SIGKILL",
                });
                process.kill(-cliPid, "SIGKILL");
              }
              const status = await untilAborted(startup, () => child.exited);
              report({
                kind: "cli-start-result",
                ...status,
                stdout: child.stdout,
                stderr: child.stderr,
              });
              assert.deepEqual(
                status,
                mode.kind === "interrupt"
                  ? { exitCode: null, signal: "SIGKILL" }
                  : { exitCode: 0, signal: null },
              );
              if (mode.kind === "normal") {
                const init = Schema.decodeUnknownSync(
                  Schema.Struct({
                    status: Schema.Literal("initialized"),
                  }),
                );
                init(JSON.parse(child.stdout));
              } else transport.assertOwned();
              return transport;
            },
            () =>
              protectScratch(root, () =>
                stopGroup(cliPid, groupEvidence, (pgid) =>
                  ownsGroup(launch, pgid),
                ),
              ),
          );
        };
        const initial = initPassphrase
          ? await startColdInit()
          : await startDirectServer();
        if (mode.kind === "interrupt") return mode.use();
        let identity = launch;
        const server = restartableServer(initial, {
          signal: active,
          pending,
          streams: sseCleanup,
          async stop({ serverPid }) {
            await protectScratch(root, () =>
              stopGroup(serverPid, groupEvidence, (pgid) =>
                ownsGroup(identity, pgid),
              ),
            );
          },
          async start() {
            build.verify();
            identity = launchIdentity(cleanup, launches.length);
            launches.push(identity);
            let child: ReturnType<typeof startGroup>;
            try {
              child = startGroup([sandboxExec, "-f", profile, build.server], {
                cwd: root,
                env: cliEnv,
                launchFd: identity.fd,
              });
            } finally {
              identity.close();
            }
            const serverPid = child.pgid;
            assert.ok(serverPid);
            groups.add(serverPid);
            const ready = await waitFor(
              () => {
                assert.ok(
                  child.running,
                  `Restart exited early (${child.status}): ${child.stderr}`,
                );
                if (!child.stdout.includes("\n")) return undefined;
                return readyLine(JSON.parse(child.stdout.split("\n")[0] ?? ""));
              },
              AbortSignal.any([active, AbortSignal.timeout(8_000)]),
            );
            await verifyListener(serverPid, ready, identity);
            report({
              kind: "server-restarted",
              serverPid,
              database,
              port: ready.port,
            });
            return connectTransport({ serverPid, port: ready.port });
          },
        });
        finishRestart = server.finish;
        const cliBytes: CliSession["cliBytes"] = (argv, { stdin, signal }) => {
          validateCliArgs(argv);
          server.current().assertOwned();
          const commandSignal = AbortSignal.any([active, signal]);
          commandSignal.throwIfAborted();
          verifyDigest(staged.cli, build.sha256.cli);
          const entry = launchIdentity(cleanup, launches.length);
          launches.push(entry);
          try {
            return pending.track(
              runGroupBytes([sandboxExec, "-f", profile, staged.cli, ...argv], {
                cwd: root,
                env: cliEnv,
                timeoutMs: 10_000,
                signal: commandSignal,
                launchFd: entry.fd,
                owns: (pgid) => ownsGroup(entry, pgid),
                evidence: groupEvidence,
                ...(stdin !== undefined && { stdin }),
                onStopFailure: (pgid) => {
                  entry.unverified.add(pgid);
                },
              }),
              isCleanupFailure,
            );
          } finally {
            entry.close();
          }
        };
        const expected = `todo 0.1.0 build=${build.source} contract=${initial.health.contract}`;
        const version = await cliBytes(["--version"], { signal: active });
        assert.equal(version.exitCode, 0, version.stderrBytes.toString());
        assert.equal(version.stdoutBytes.toString().trimEnd(), expected);
        active.throwIfAborted();
        return mode.use({
          root,
          env,
          database,
          get port() {
            return server.current().port;
          },
          get serverPid() {
            return server.current().serverPid;
          },
          signal: active,
          get health() {
            return server.current().health;
          },
          restartServer: server.restartServer,
          version: expected,
          profile,
          groupEvidence,
          cliBytes,
          request: (path, options) => server.current().request(path, options),
          openSse: (path, options) => server.current().openSse(path, options),
        });
      },
      () => end.abort(),
      () => finishRestart?.(),
      () => pending.finish(),
      () => sseCleanup.finish(),
      () => lease.close().then(() => undefined),
      () => stopDetachedGroups(cleanup, launches, groupEvidence),
      () =>
        protectScratch(root, () => {
          for (const pgid of groups)
            report({ kind: "group-empty", ...requireEmptyGroup(pgid) });
          for (const port of ports) requireReleasedListener(port);
        }),
    );
  });
  assert.equal(existsSync(scratchRoot), false);
  build.verify();
  report({ kind: "scratch-released", root: scratchRoot, ports: [...ports] });
  return value;
}

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Readable, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { Schema } from "effect";
import { withCleanup } from "../../../src/cleanup-error.mjs";
import { chromiumWindow } from "../../../src/electron/chromium.ts";
import { chromiumPipe } from "../../../src/electron/pipe.ts";
import { sandboxExec } from "../../../src/isolation.ts";
import {
  startGroup,
  stopGroup,
  untilAborted,
} from "../../../src/process-group.ts";
import {
  runScenario,
  type ScenarioResult,
} from "../../../src/scenario-runner.ts";
import { protectScratch, withScratch } from "../../../src/scratch.ts";
import { withKeychainWatch } from "../candidate/watch.ts";
import { openControlLease } from "../control-lease.ts";
import { FORBIDDEN_M69_PORTS, validateM69Config } from "../m6-9/driver.ts";
import { createM72ScenarioDriver } from "./probes.ts";
import {
  buildM72Scenario,
  buildSignInScenario,
  M72_CHECKBOXES,
  type M72CheckboxId,
} from "./scenarios.ts";
import {
  M72_FIXTURE_SPEC,
  type M72SeriesReadback,
  seedM72Fixtures,
  verifyM72SeriesReadback,
} from "./seed.ts";

const ReadyLine = Schema.decodeUnknownSync(
  Schema.Struct({
    name: Schema.Literal("todo-server"),
    state: Schema.Literal("ready"),
    port: Schema.Int,
  }),
);

type ParsedArgs = {
  readonly cliBin: string;
  readonly serverBin: string;
  readonly electronBin: string;
  readonly distDir: string;
  readonly outDir?: string | undefined;
  readonly checkId?: M72CheckboxId | undefined;
};

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const [cliBin, serverBin, electronBin, distDir, ...rest] = argv;
  if (!cliBin || !serverBin || !electronBin || !distDir) {
    throw new Error(
      "Usage: run.ts <cliBin> <serverBin> <electronBin> <distDir> [--out <evidenceDir>] [--check <checkboxId>]",
    );
  }
  let outDir: string | undefined;
  let checkId: M72CheckboxId | undefined;
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (flag === "--out" && value) {
      outDir = resolve(value);
      i += 1;
    } else if (flag === "--check" && value) {
      const matched = M72_CHECKBOXES.find((c) => c.id === value);
      if (!matched) throw new Error(`Unknown --check ${value}`);
      checkId = matched.id;
      i += 1;
    } else {
      throw new Error(`Unexpected argument ${String(flag)}`);
    }
  }
  return {
    cliBin: resolve(cliBin),
    serverBin: resolve(serverBin),
    electronBin: resolve(electronBin),
    distDir: resolve(distDir),
    outDir,
    checkId,
  };
}

function lsofPortPids(port: number): number[] {
  const probe = spawnSync(
    "/usr/sbin/lsof",
    ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fp"],
    { encoding: "utf8", timeout: 5_000 },
  );
  return probe.stdout
    .split("\n")
    .filter((line) => /^p\d+$/u.test(line))
    .map((line) => Number(line.slice(1)));
}

async function runCliInit(
  leaseProfile: string,
  cliBin: string,
  profileName: string,
  passphrase: string | undefined,
  cwd: string,
  env: Record<string, string>,
  signal: AbortSignal,
) {
  const group = startGroup(
    [
      sandboxExec,
      "-f",
      leaseProfile,
      cliBin,
      "init",
      "--profile",
      profileName,
      ...(passphrase !== undefined ? ["--password-stdin"] : []),
      "--format",
      "json",
    ],
    {
      cwd,
      env,
      ...(passphrase !== undefined ? { stdin: `${passphrase}\n` } : {}),
    },
  );
  const done = await untilAborted(signal, () => group.exited);
  assert.equal(done.exitCode, 0, group.stderr);
}

/** Runs all 16 M7-2 real-use checkboxes against a packaged rewrite Electron build under A.6 Keychain watch. */
export async function runM72Walkthrough(
  argv: readonly string[],
): Promise<void> {
  const parsed = parseCliArgs(argv);
  const controller = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.once(sig, () => controller.abort(new Error(sig)));
  }
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(240_000),
  ]);

  let launchedPort = 0;
  const events: object[] = [];
  const report = (entry: object) => {
    events.push(entry);
    process.stdout.write(`${JSON.stringify(entry)}\n`);
  };

  await withScratch("m72-electron", async (scratchRoot, scratchEnv) => {
    const config = validateM69Config({
      cliBin: parsed.cliBin,
      serverBin: parsed.serverBin,
      electronBin: parsed.electronBin,
      distDir: parsed.distDir,
      scratchHome: scratchRoot,
      port: 0,
    });
    for (const bin of [
      parsed.cliBin,
      config.serverBin,
      config.electronBin,
      config.distDir,
    ]) {
      assert.ok(isAbsolute(bin) && existsSync(bin), `Missing path ${bin}`);
    }

    const evidenceDir = parsed.outDir ?? join(scratchRoot, "evidence");
    mkdirSync(evidenceDir, { recursive: true, mode: 0o700 });
    const homeDir = scratchEnv.HOME ?? scratchRoot;
    const dbPath = join(homeDir, "t.db");
    const appDir = join(scratchRoot, "app");
    cpSync(config.distDir, join(appDir, "dist"), { recursive: true });
    writeFileSync(
      join(appDir, "non-showing.cjs"),
      `const { BrowserWindow } = require("electron");
BrowserWindow.prototype.show = function () {
  if (this.isVisible()) throw new Error("The native window became visible");
};
require("./dist/desktop/main.cjs");
`,
      { mode: 0o600 },
    );
    writeFileSync(
      join(appDir, "package.json"),
      JSON.stringify({ name: "m72-scratch-electron", main: "non-showing.cjs" }),
      { mode: 0o600 },
    );

    const ownedGroups = new Set<number>();
    const groupEvidence = (
      pgid: number,
      remaining: number,
      unreaped: number,
    ) => {
      ownedGroups.add(pgid);
      assert.equal(remaining + unreaped, 0);
    };
    const privateEnv = { ...scratchEnv, TODO_DB: dbPath, TODO_PORT: "0" };
    const lease = await openControlLease(
      scratchRoot,
      privateEnv,
      groupEvidence,
    );
    const serverGroup = startGroup(
      [sandboxExec, "-f", lease.profile, config.serverBin],
      {
        cwd: scratchRoot,
        env: privateEnv,
        streamStdout: true,
      },
    );
    const serverStdout = serverGroup.stdoutStream;
    const serverPgid = serverGroup.pgid;
    assert.ok(serverPgid && serverStdout);
    const serverPid = serverPgid;

    try {
      const port = await new Promise<number>((resolvePort, rejectPort) => {
        const lines = createInterface({ input: serverStdout });
        const timer = setTimeout(
          () => rejectPort(new Error("todo-server did not announce port")),
          15_000,
        );
        lines.on("line", (line) => {
          try {
            const ready = ReadyLine(JSON.parse(line));
            clearTimeout(timer);
            lines.close();
            resolvePort(ready.port);
          } catch {}
        });
      });
      launchedPort = port;
      assert.ok(!FORBIDDEN_M69_PORTS.has(port), `Forbidden port ${port}`);
      const baseUrl = `http://127.0.0.1:${port}`;

      const targets = parsed.checkId
        ? M72_CHECKBOXES.filter((c) => c.id === parsed.checkId)
        : M72_CHECKBOXES;
      const checkResults: Array<{
        readonly number: number;
        readonly id: M72CheckboxId;
        readonly title: string;
        readonly status: ScenarioResult["kind"];
        readonly screenshot: string;
      }> = [];
      let seriesReadback: M72SeriesReadback | undefined;

      await withKeychainWatch({
        root: scratchRoot,
        env: scratchEnv,
        serverPid,
        groupEvidence,
        signal,
        report,
        evidence: evidenceDir,
        run: ({ owned, voided }) => ({
          async use() {
            owned.add(serverPgid);
            await runCliInit(
              lease.profile,
              parsed.cliBin,
              M72_FIXTURE_SPEC.defaultProfileName,
              M72_FIXTURE_SPEC.passphrase,
              scratchRoot,
              privateEnv,
              signal,
            );
            await runCliInit(
              lease.profile,
              parsed.cliBin,
              M72_FIXTURE_SPEC.secondaryProfileName,
              undefined,
              scratchRoot,
              privateEnv,
              signal,
            );

            const seeded = await seedM72Fixtures({
              baseUrl,
              passphrase: M72_FIXTURE_SPEC.passphrase,
              signal,
            });

            const electronChild = spawn(
              sandboxExec,
              [
                "-f",
                lease.profile,
                config.electronBin,
                "--no-sandbox",
                "--disable-gpu",
                "--use-mock-keychain",
                "--remote-debugging-pipe",
                appDir,
                "--scratch",
              ],
              {
                cwd: scratchRoot,
                env: {
                  ...privateEnv,
                  CFFIXED_USER_HOME: scratchEnv.HOME,
                  TODO_ELECTRON_CONTROLS: lease.config,
                  TODO_ELECTRON_SCRATCH_PORT: String(port),
                },
                stdio: ["pipe", "pipe", "pipe", "pipe", "pipe"],
              },
            );
            const exited = new Promise<void>((res) => {
              electronChild.once("close", () => res());
            });
            const pipeOut = electronChild.stdio[4];
            const pipeIn = electronChild.stdio[3];
            assert.ok(
              pipeOut instanceof Readable && pipeIn instanceof Writable,
            );
            const pipe = chromiumPipe({ read: pipeOut, write: pipeIn });

            let stderr = "";
            electronChild.stderr?.on("data", (chunk: Buffer) => {
              stderr += chunk.toString("utf8");
            });
            await new Promise<void>((resolveReady, rejectReady) => {
              assert.ok(electronChild.stdout);
              let leaseClosed = false;
              const timer = setTimeout(
                () =>
                  rejectReady(new Error(`Renderer load timeout: ${stderr}`)),
                45_000,
              );
              const lines = createInterface({ input: electronChild.stdout });
              lines.on("line", (line) => {
                if (
                  !leaseClosed &&
                  line.includes('"kind":"electron-main-controls"')
                ) {
                  leaseClosed = true;
                  assert.match(
                    line,
                    /inherited: all four controls reproduced/u,
                  );
                  void lease.close();
                }
                if (line.includes('"kind":"renderer-loaded"')) {
                  clearTimeout(timer);
                  lines.close();
                  resolveReady();
                }
              });
            });

            const pageUrl = pathToFileURL(
              join(appDir, "dist/renderer/index.html"),
            );
            const page = await chromiumWindow(pipe.send, pageUrl, signal);
            const capturePng = async (name: string) => {
              const res = (await page.command(
                "Page.captureScreenshot",
                { format: "png" },
                signal,
              )) as { data: string };
              const bytes = Buffer.from(res.data, "base64");
              assert.equal(
                bytes.subarray(0, 8).toString("hex"),
                "89504e470d0a1a0a",
              );
              const file = join(evidenceDir, `${name}.png`);
              writeFileSync(file, bytes, { mode: 0o600 });
              return file;
            };

            await withCleanup(
              async () => {
                assert.equal(voided(), false, "Keychain notification detected");
                const driver = createM72ScenarioDriver({
                  evaluateDom: async (expression, activeSignal) => {
                    const out = (await page.command(
                      "Runtime.evaluate",
                      { expression, returnByValue: true },
                      activeSignal,
                    )) as { result?: { value?: unknown } };
                    return out.result?.value;
                  },
                  onCaptureCheck: async (checkId) => {
                    const meta = M72_CHECKBOXES.find((c) => c.id === checkId);
                    const prefix = meta
                      ? String(meta.number).padStart(2, "0")
                      : "00";
                    await capturePng(`${prefix}-${checkId}`);
                  },
                });

                const signInResult = await runScenario(
                  buildSignInScenario(M72_FIXTURE_SPEC.passphrase),
                  {
                    signal,
                    withSession: (use) => use({ window: page }),
                    drivers: { electron: driver },
                  },
                );
                assert.equal(
                  signInResult.kind,
                  "passed",
                  JSON.stringify(signInResult),
                );

                for (const check of targets) {
                  const scenario = buildM72Scenario(check.id);
                  const result = await runScenario(scenario, {
                    signal,
                    withSession: (use) => use({ window: page }),
                    drivers: { electron: driver },
                  });
                  const prefix = String(check.number).padStart(2, "0");
                  const shot = join(evidenceDir, `${prefix}-${check.id}.png`);
                  if (result.kind !== "passed") {
                    const ax = await page.elements(signal);
                    writeFileSync(
                      join(evidenceDir, `${prefix}-${check.id}.ax.json`),
                      `${JSON.stringify(
                        ax.map(({ role, name }) => ({ role, name })),
                        null,
                        2,
                      )}\n`,
                      { mode: 0o600 },
                    );
                    await capturePng(`${prefix}-${check.id}-failed`);
                  }
                  checkResults.push({
                    number: check.number,
                    id: check.id,
                    title: check.title,
                    status: result.kind,
                    screenshot: shot,
                  });
                  assert.equal(result.kind, "passed", JSON.stringify(result));
                }

                if (!parsed.checkId) {
                  seriesReadback = await verifyM72SeriesReadback({
                    baseUrl,
                    seeded,
                    signal,
                  });
                }
                assert.equal(
                  voided(),
                  false,
                  "Keychain notification during M7-2 run",
                );
              },
              () => pipe.close(),
              () => {
                if (electronChild.exitCode === null)
                  electronChild.kill("SIGTERM");
              },
              () => untilAborted(AbortSignal.timeout(5_000), () => exited),
            );
          },
          async drain() {},
        }),
      });

      const summary = {
        checkboxesPassed: checkResults.filter((r) => r.status === "passed")
          .length,
        checkboxesTotal: targets.length,
        checks: checkResults,
        seriesReadback,
        keychainEventCount: events.length,
      };
      writeFileSync(
        join(evidenceDir, "m7-2-report.json"),
        `${JSON.stringify(summary, null, 2)}\n`,
        { mode: 0o600 },
      );
      report({ kind: "m7-2-summary", ...summary });
    } finally {
      await protectScratch(scratchRoot, async () => {
        await lease.close();
        await stopGroup(serverPgid, groupEvidence);
      });
    }
  });

  if (launchedPort > 0) {
    assert.deepEqual(
      lsofPortPids(launchedPort),
      [],
      `Port ${launchedPort} still bound`,
    );
  }
  assert.deepEqual(
    lsofPortPids(14310),
    [],
    "Reserved port 14310 unexpectedly bound",
  );
}

if (import.meta.main) {
  void runM72Walkthrough(process.argv.slice(2));
}

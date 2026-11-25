#!/usr/bin/env bun

import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Readable, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const SYNTHETIC_PASSPHRASE = "verify-electron-scratch-passphrase-2026";
const SECRET_PATTERN = /(?:ses|tok)_[\da-f]{64}/gu;
const KEYCHAIN_PREDICATE =
  'process == "SecurityAgent" OR (eventMessage CONTAINS[c] "keychain" AND eventMessage CONTAINS[c] "notification")';

type Appearance = "light" | "dark";
type LayoutMode = "wide" | "compact";

function usage(): string {
  return [
    "Usage: verify.ts [--bin-dir <dir>] [--dist-dir <dir>] [--electron-bin <path>] [--appearance light|dark] [--layout wide|compact] [--evidence-dir <dir>] [--help]",
    "",
    "Runs an isolated §5 sandboxed Electron CDP verification drive with Keychain log watch.",
    "Requires an exclusive PORT 14310 lease for openControlLease.",
    "",
    "Options:",
    "  --bin-dir <dir>         Dir containing todo, todo-server, libtodo-sqlite3.dylib",
    "  --dist-dir <dir>        Electron dist dir (default <repo>/apps/electron/dist)",
    "  --electron-bin <path>   Electron binary path",
    "  --appearance <mode>     light | dark (default: light)",
    "  --layout <mode>         wide | compact (default: wide)",
    "  --evidence-dir <dir>    Durable evidence output dir outside scratch temp",
    "  --help                  Show this help and exit 0",
  ].join("\n");
}

function parseArgs(argv: readonly string[]) {
  let binDir: string | undefined;
  let distDir: string | undefined;
  let electronBin: string | undefined;
  let evidenceDir: string | undefined;
  let appearance: Appearance = "light";
  let layout: LayoutMode = "wide";
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (
      arg === "--bin-dir" ||
      arg === "--dist-dir" ||
      arg === "--electron-bin" ||
      arg === "--evidence-dir" ||
      arg === "--appearance" ||
      arg === "--layout"
    ) {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error(`${arg} requires a value`);
      }
      if (arg === "--bin-dir") binDir = next;
      else if (arg === "--dist-dir") distDir = next;
      else if (arg === "--electron-bin") electronBin = next;
      else if (arg === "--evidence-dir") evidenceDir = next;
      else if (arg === "--appearance") {
        if (next !== "light" && next !== "dark") {
          throw new Error(`Invalid --appearance ${next}; expected light|dark`);
        }
        appearance = next;
      } else if (arg === "--layout") {
        if (next !== "wide" && next !== "compact") {
          throw new Error(`Invalid --layout ${next}; expected wide|compact`);
        }
        layout = next;
      }
      i += 1;
    } else if (arg?.startsWith("--appearance=")) {
      const v = arg.slice("--appearance=".length);
      if (v !== "light" && v !== "dark")
        throw new Error(`Invalid --appearance=${v}`);
      appearance = v;
    } else if (arg?.startsWith("--layout=")) {
      const v = arg.slice("--layout=".length);
      if (v !== "wide" && v !== "compact")
        throw new Error(`Invalid --layout=${v}`);
      layout = v;
    } else if (arg?.startsWith("--bin-dir=")) {
      binDir = arg.slice("--bin-dir=".length);
    } else if (arg?.startsWith("--dist-dir=")) {
      distDir = arg.slice("--dist-dir=".length);
    } else if (arg?.startsWith("--electron-bin=")) {
      electronBin = arg.slice("--electron-bin=".length);
    } else if (arg?.startsWith("--evidence-dir=")) {
      evidenceDir = arg.slice("--evidence-dir=".length);
    } else {
      throw new Error(`Unknown argument: ${String(arg)}`);
    }
  }
  return {
    binDir,
    distDir,
    electronBin,
    evidenceDir,
    appearance,
    layout,
    help,
  };
}

function utcStamp(): string {
  return new Date()
    .toISOString()
    .replace(/[-:]/gu, "")
    .replace(/\.\d+Z$/u, "Z");
}

function resolveRepoRoot(): string {
  return realpathSync(
    execFileSync("/usr/bin/git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      timeout: 5_000,
    }).trim(),
  );
}

function lsofPortPids(port: number): number[] {
  const probe = spawnSync(
    "/usr/sbin/lsof",
    ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fp"],
    { encoding: "utf8", timeout: 5_000 },
  );
  return (probe.stdout ?? "")
    .split("\n")
    .filter((line) => /^p\d+$/u.test(line))
    .map((line) => Number(line.slice(1)));
}

function assertNoSecrets(text: string, label: string): void {
  if (text.includes(SYNTHETIC_PASSPHRASE)) {
    throw new Error(`Synthetic passphrase appeared in ${label}`);
  }
  if (SECRET_PATTERN.test(text)) {
    SECRET_PATTERN.lastIndex = 0;
    throw new Error(`Bearer credential pattern appeared in ${label}`);
  }
  SECRET_PATTERN.lastIndex = 0;
}

async function httpJson(
  url: string,
  method: "GET" | "POST",
  bearer: string | undefined,
  body: unknown,
  signal: AbortSignal,
): Promise<unknown> {
  const res = await fetch(url, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal,
  });
  if (!res.ok) {
    throw new Error(`${method} ${url} -> ${res.status}: ${await res.text()}`);
  }
  return res.json();
}

async function main(): Promise<number> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }

  if (process.env.TODO_PORT_TRAP === "1") {
    throw new Error(
      "Refusing verify-electron run under TODO_PORT_TRAP=1 (port-free trap prohibits §5 isolation controls)",
    );
  }
  if (process.env.TODO_PORT === "4310" || process.env.TODO_PORT === "14310") {
    throw new Error(`Refusing forbidden TODO_PORT=${process.env.TODO_PORT}`);
  }
  const initial14310 = lsofPortPids(14310);
  if (initial14310.length > 0) {
    throw new Error(
      `Refusing launch: port 14310 already held by PID(s) ${initial14310.join(", ")}`,
    );
  }

  const repoRoot = resolveRepoRoot();
  const binDir = resolve(
    repoRoot,
    opts.binDir ?? process.env.TODO_BIN_DIR ?? join(repoRoot, ".scratch/bin"),
  );
  const distDir = resolve(
    repoRoot,
    opts.distDir ?? join(repoRoot, "apps/electron/dist"),
  );
  const electronBin = resolve(
    repoRoot,
    opts.electronBin ??
      join(
        repoRoot,
        "apps/electron/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron",
      ),
  );
  const cliBin = join(binDir, "todo");
  const serverBin = join(binDir, "todo-server");
  const engineLib = join(binDir, "libtodo-sqlite3.dylib");
  for (const required of [
    cliBin,
    serverBin,
    engineLib,
    electronBin,
    join(distDir, "desktop/main.cjs"),
    join(distDir, "desktop/preload.cjs"),
    join(distDir, "renderer/index.html"),
  ]) {
    if (!existsSync(required)) {
      throw new Error(`Missing required artifact: ${required}`);
    }
  }

  const darwinTemp = realpathSync(
    execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
      encoding: "utf8",
      timeout: 5_000,
    }).trim(),
  );
  const evidenceDir = resolve(
    repoRoot,
    opts.evidenceDir ??
      join(repoRoot, ".scratch/evidence", `verify-electron-${utcStamp()}`),
  );
  if (evidenceDir === darwinTemp || evidenceDir.startsWith(`${darwinTemp}/`)) {
    throw new Error(
      `--evidence-dir must reside outside scratch temp (${darwinTemp})`,
    );
  }
  mkdirSync(evidenceDir, { recursive: true, mode: 0o700 });

  const doctorScript = join(import.meta.dirname, "doctor.ts");
  const doctorRun = spawnSync(
    process.execPath,
    [
      "--no-install",
      doctorScript,
      "--bin-dir",
      binDir,
      "--dist-dir",
      distDir,
      "--electron-bin",
      electronBin,
      "--json",
    ],
    { cwd: repoRoot, encoding: "utf8", timeout: 15_000 },
  );
  writeFileSync(
    join(evidenceDir, "doctor.json"),
    doctorRun.stdout || `${JSON.stringify({ exitCode: doctorRun.status })}\n`,
    { mode: 0o600 },
  );
  if (doctorRun.status !== 0) {
    throw new Error(
      `verify-electron doctor failed (exit ${String(doctorRun.status)}): ${doctorRun.stderr || doctorRun.stdout}`,
    );
  }

  const [
    { openControlLease, waitFor },
    { withFinalKeychainWatch },
    { readProcessTable, watchMatches },
    { sandboxExec },
    { withScratch, protectScratch },
    { runGroup, startGroup, stopGroup },
    { chromiumWindow },
    { chromiumPipe },
    { requireEmptyGroup, requireReleasedListener },
    { withCleanup },
    { observeWindow, editorExpression, listExpression },
  ] = await Promise.all([
    import("../../../../harness/scripts/electron/control-lease.ts"),
    import("../../../../harness/scripts/electron/keychain-watch.ts"),
    import("../../../../harness/scripts/electron/keychain-attribution.ts"),
    import("../../../../harness/src/isolation.ts"),
    import("../../../../harness/src/scratch.ts"),
    import("../../../../harness/src/process-group.ts"),
    import("../../../../harness/src/electron/chromium.ts"),
    import("../../../../harness/src/electron/pipe.ts"),
    import("../../../../harness/src/rewrite/process-evidence.ts"),
    import("../../../../harness/src/cleanup-error.mjs"),
    import("../../../../harness/scripts/electron/m4-9/observe-window.ts"),
  ]);

  const controller = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.once(sig, () =>
      controller.abort(new Error(`Interrupted by ${sig}`)),
    );
  }
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(180_000),
  ]);

  let capturedScratchRoot = "";
  let capturedServerPort = 0;
  const ownedGroups = new Set<number>();
  const screenshotName = `electron-${opts.layout}-${opts.appearance}.png`;

  await withScratch("verify-electron", async (scratchRoot, scratchEnv) => {
    capturedScratchRoot = scratchRoot;
    const dbPath = join(scratchEnv.HOME, "t.db");
    assert.ok(Buffer.byteLength(`${dbPath}.sock`) < 104);
    const privateEnv: Record<string, string> = {
      ...scratchEnv,
      TODO_DB: dbPath,
      TODO_PORT: "0",
    };

    const appDir = join(scratchRoot, "app");
    cpSync(distDir, join(appDir, "dist"), { recursive: true });
    writeFileSync(
      join(appDir, "non-showing.cjs"),
      `const { BrowserWindow } = require("electron");
BrowserWindow.prototype.show = function () {
  process.stdout.write(JSON.stringify({ kind: "non-showing-window", visible: this.isVisible() }) + "\\n");
  if (this.isVisible()) throw new Error("Non-showing BrowserWindow became visible");
};
BrowserWindow.prototype.focus = function () {};
require("./dist/desktop/main.cjs");
`,
      { mode: 0o600 },
    );
    writeFileSync(
      join(appDir, "package.json"),
      JSON.stringify({
        name: "verify-electron-scratch-host",
        main: "non-showing.cjs",
      }),
      { mode: 0o600 },
    );

    const groupEvidence = (
      pgid: number,
      remaining: number,
      unreaped: number,
    ) => {
      ownedGroups.add(pgid);
      assert.equal(
        remaining + unreaped,
        0,
        `Owned process group ${pgid} retained ${remaining} live / ${unreaped} unreaped members`,
      );
    };

    const lease = await openControlLease(
      scratchRoot,
      privateEnv,
      groupEvidence,
      "outside-electron",
    );

    const serverGroup = startGroup(
      [sandboxExec, "-f", lease.profile, serverBin],
      {
        cwd: scratchRoot,
        env: privateEnv,
        streamStdout: true,
      },
    );
    const serverPgid = serverGroup.pgid;
    assert.ok(serverPgid && serverGroup.stdoutStream);
    ownedGroups.add(serverPgid);

    try {
      const serverStdout = serverGroup.stdoutStream;
      const port = await new Promise<number>((resolvePort, rejectPort) => {
        const lines = createInterface({ input: serverStdout });
        const timer = setTimeout(
          () => rejectPort(new Error("todo-server ready timeout")),
          15_000,
        );
        lines.on("line", (line) => {
          try {
            const parsed = JSON.parse(line) as {
              name?: string;
              state?: string;
              port?: number;
            };
            if (
              parsed.name === "todo-server" &&
              parsed.state === "ready" &&
              typeof parsed.port === "number"
            ) {
              clearTimeout(timer);
              lines.close();
              resolvePort(parsed.port);
            }
          } catch {
            // ignore non-ready lines
          }
        });
      });
      assert.notEqual(port, 4310);
      assert.notEqual(port, 14310);
      capturedServerPort = port;
      const baseUrl = `http://127.0.0.1:${port}`;

      const initResult = await runGroup(
        [
          sandboxExec,
          "-f",
          lease.profile,
          cliBin,
          "init",
          "--profile",
          "Default",
          "--password-stdin",
          "--format",
          "json",
        ],
        {
          cwd: scratchRoot,
          env: privateEnv,
          stdin: `${SYNTHETIC_PASSPHRASE}\n`,
          timeoutMs: 25_000,
          signal,
          evidence: groupEvidence,
        },
      );
      assert.equal(initResult.exitCode, 0, initResult.stderr);

      const supervisor = readProcessTable().get(process.pid);
      assert.ok(supervisor);
      const watch = startGroup(
        [
          "/usr/bin/log",
          "stream",
          "--level",
          "info",
          "--style",
          "compact",
          "--predicate",
          KEYCHAIN_PREDICATE,
        ],
        { cwd: scratchRoot, env: scratchEnv },
      );
      assert.ok(watch.pgid);
      const watchPgid = watch.pgid;
      ownedGroups.add(watchPgid);
      const watchOwned = new Set<number>([
        process.pid,
        supervisor.pgid,
        serverPgid,
        watchPgid,
      ]);
      const tables = new Map<string, ReturnType<typeof readProcessTable>>();
      const classify = () =>
        watchMatches({ stdout: watch.stdout, owned: watchOwned, tables });
      const voided = () => classify().notification || !watch.running;

      let keychainResult: Record<string, unknown> | undefined;
      let telemetryPayload: Record<string, unknown> | undefined;
      let electronMainLines: string[] = [];
      let electronStderr = "";

      await withCleanup(
        async () => {
          await waitFor(
            () =>
              watch.stdout.includes("Filtering the log data") || !watch.running,
            AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
          );

          const electronChild = spawn(
            sandboxExec,
            [
              "-f",
              lease.profile,
              electronBin,
              "--no-sandbox",
              "--disable-gpu",
              "--use-mock-keychain",
              "--remote-debugging-pipe",
              appDir,
              "--scratch",
            ],
            {
              cwd: scratchRoot,
              detached: true,
              env: {
                ...privateEnv,
                CFFIXED_USER_HOME: scratchEnv.HOME,
                TODO_ELECTRON_CONTROLS: lease.config,
                TODO_ELECTRON_SCRATCH_PORT: String(port),
              },
              stdio: ["pipe", "pipe", "pipe", "pipe", "pipe"],
            },
          );
          const electronPgid = electronChild.pid;
          assert.ok(electronPgid, "Missing Electron child PID/PGID");
          ownedGroups.add(electronPgid);
          watchOwned.add(electronPgid);

          const exited = new Promise<{
            exitCode: number | null;
            signal: string | null;
          }>((res) => {
            electronChild.once("close", (exitCode, sig) =>
              res({ exitCode, signal: sig }),
            );
          });
          const [pipeIn, pipeOut] = [
            electronChild.stdio[3],
            electronChild.stdio[4],
          ];
          assert.ok(pipeOut instanceof Readable && pipeIn instanceof Writable);
          const pipe = chromiumPipe({ read: pipeOut, write: pipeIn });

          electronChild.stderr?.on("data", (chunk: Buffer) => {
            electronStderr += chunk.toString("utf8");
          });
          const mainLines: string[] = [];
          let controlsMatched = false;
          let rendererLoaded = false;
          if (electronChild.stdout) {
            createInterface({ input: electronChild.stdout }).on(
              "line",
              (line) => {
                mainLines.push(line);
                if (line.includes('"kind":"electron-main-controls"')) {
                  assert.match(
                    line,
                    /inherited: all four controls reproduced/u,
                  );
                  controlsMatched = true;
                }
                if (line.includes('"kind":"renderer-loaded"')) {
                  rendererLoaded = true;
                }
              },
            );
          }

          return withFinalKeychainWatch({
            async use() {
              assert.equal(
                voided(),
                false,
                "Keychain watch failed before launch",
              );
              await waitFor(
                () =>
                  controlsMatched ||
                  electronChild.exitCode !== null ||
                  voided(),
                AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
              );
              assert.equal(
                controlsMatched,
                true,
                `Controls failed: ${electronStderr}`,
              );
              await lease.close();

              await waitFor(
                () =>
                  rendererLoaded || electronChild.exitCode !== null || voided(),
                AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
              );
              assert.equal(
                rendererLoaded,
                true,
                `Renderer did not load: ${electronStderr}`,
              );
              assert.equal(
                voided(),
                false,
                "Keychain notification during launch",
              );

              const entryUrl = pathToFileURL(
                join(appDir, "dist/renderer/index.html"),
              );
              const page = await chromiumWindow(pipe.send, entryUrl, signal);
              const obs = await observeWindow(pipe.send, entryUrl, signal);
              const installInfo = await obs.install();

              await page.command(
                "Emulation.setDeviceMetricsOverride",
                {
                  width: 1100,
                  height: 750,
                  deviceScaleFactor: 2,
                  mobile: false,
                },
                signal,
              );

              const hasElement = async (role: string, name: string) => {
                const els = await page.elements(signal);
                return els.some((e) => e.role === role && e.name === name);
              };
              const waitRole = async (
                role: string,
                name: string,
                timeoutMs = 15_000,
              ) => {
                const limit = AbortSignal.any([
                  signal,
                  AbortSignal.timeout(timeoutMs),
                ]);
                const deadline = performance.now() + timeoutMs;
                while (true) {
                  limit.throwIfAborted();
                  if (await hasElement(role, name)) {
                    return;
                  }
                  if (performance.now() >= deadline) {
                    throw new Error(`Timed out waiting for ${role} "${name}"`);
                  }
                  await delay(40, undefined, { signal: limit });
                }
              };

              // 1. Sign in
              await waitRole("heading", "Sign in to Todo");
              await obs.fill("Passphrase", SYNTHETIC_PASSPHRASE);
              await obs.click("button", "Sign in");
              await waitRole("heading", "All tasks");

              // 2. Appearance selection
              await page.command(
                "Emulation.setEmulatedMedia",
                {
                  features: [
                    {
                      name: "prefers-color-scheme",
                      value: opts.appearance,
                    },
                  ],
                },
                signal,
              );
              await obs.clickPrefix("button", "Settings");
              await waitRole("heading", "Appearance");
              await obs.click(
                "radio",
                opts.appearance === "dark"
                  ? "Dark appearance"
                  : "Light appearance",
              );
              {
                const themeLimit = AbortSignal.any([
                  signal,
                  AbortSignal.timeout(8_000),
                ]);
                while (
                  (await obs.query(
                    `document.documentElement.dataset.theme ?? document.documentElement.getAttribute('data-appearance') ?? null`,
                  )) !== opts.appearance
                ) {
                  themeLimit.throwIfAborted();
                  await delay(30, undefined, { signal: themeLimit });
                }
              }
              await obs.clickPrefix("button", "All tasks");
              await waitRole("heading", "All tasks");

              // 3. Layout mode
              if (opts.layout === "compact") {
                await obs.click("button", "Compact mode");
                await page.command(
                  "Emulation.setDeviceMetricsOverride",
                  {
                    width: 393,
                    height: 640,
                    deviceScaleFactor: 2,
                    mobile: false,
                  },
                  signal,
                );
                const layoutLimit = AbortSignal.any([
                  signal,
                  AbortSignal.timeout(8_000),
                ]);
                while (
                  (await obs.query(
                    `document.querySelector('.todo-shell')?.getAttribute('data-layout') ?? null`,
                  )) !== "compact"
                ) {
                  layoutLimit.throwIfAborted();
                  await delay(30, undefined, { signal: layoutLimit });
                }
              }

              // 4. Quick add parsed Task and inspect in Editor
              await obs.click("button", "Quick add", ".shell-actions");
              await waitRole("region", "Quick add");
              await obs.fill(
                "Title",
                "Verify Electron Task p1 #smoke",
                'section[aria-label="Quick add"]',
              );
              {
                const parseLimit = AbortSignal.any([
                  signal,
                  AbortSignal.timeout(10_000),
                ]);
                while (
                  !(await obs.query(
                    `Boolean(document.querySelector('section[aria-label="Quick add"] section[aria-label="Parsed task preview"]')?.textContent?.includes("Verify Electron Task") && !document.querySelector('section[aria-label="Quick add"] button[type="submit"]')?.hasAttribute("disabled"))`,
                  ))
                ) {
                  parseLimit.throwIfAborted();
                  await delay(30, undefined, { signal: parseLimit });
                }
              }
              await obs.click(
                "button",
                "Add task",
                'section[aria-label="Quick add"]',
              );
              await waitRole("button", "Open Verify Electron Task");
              await obs.click("button", "Open Verify Electron Task");
              await waitRole("region", "Edit task");

              // Wait for editor metadata & check overflow
              const overflow = (await obs.query(`(() => ({
                scrollWidth: document.documentElement.scrollWidth,
                clientWidth: document.documentElement.clientWidth,
                devicePixelRatio: window.devicePixelRatio,
                layout: document.querySelector('.todo-shell')?.getAttribute('data-layout') ?? null,
                theme: document.documentElement.dataset.theme ?? document.documentElement.getAttribute('data-appearance') ?? null
              }))()`)) as {
                scrollWidth: number;
                clientWidth: number;
                devicePixelRatio: number;
                layout: string | null;
                theme: string | null;
              };
              assert.ok(
                overflow.scrollWidth <= overflow.clientWidth,
                `Horizontal overflow detected: scrollWidth=${overflow.scrollWidth} > clientWidth=${overflow.clientWidth}`,
              );
              assert.equal(
                overflow.theme,
                opts.appearance,
                `Rendered theme mismatch: expected "${opts.appearance}", got "${overflow.theme}"`,
              );

              // 5. Capture 2x Retina PNG screenshot
              const shotRes = (await page.command(
                "Page.captureScreenshot",
                {
                  format: "png",
                  fromSurface: true,
                  captureBeyondViewport: false,
                },
                signal,
              )) as { data: string };
              const pngBytes = Buffer.from(shotRes.data, "base64");
              assert.equal(
                pngBytes.subarray(0, 8).toString("hex"),
                "89504e470d0a1a0a",
              );
              writeFileSync(join(evidenceDir, screenshotName), pngBytes, {
                mode: 0o600,
              });

              const editorState = await obs.query(editorExpression);
              const listState = await obs.query(listExpression);
              const diagEvents = await obs.query("window.m49.events");
              const axElements = (await page.elements(signal)).map(
                ({ role, name }) => ({ role, name }),
              );

              // 6. Server HTTP readback confirmation (token kept strictly in memory)
              const sessionBody = (await httpJson(
                `${baseUrl}/auth/sessions`,
                "POST",
                undefined,
                { passphrase: SYNTHETIC_PASSPHRASE },
                signal,
              )) as { credential: string };
              const profiles = (await httpJson(
                `${baseUrl}/profiles`,
                "GET",
                sessionBody.credential,
                undefined,
                signal,
              )) as Array<{ id: string; name: string }>;
              const defaultProfile = profiles.find((p) => p.name === "Default");
              assert.ok(
                defaultProfile,
                "Default profile missing in HTTP readback",
              );
              const serverTasks = (await httpJson(
                `${baseUrl}/profiles/${encodeURIComponent(defaultProfile.id)}/tasks`,
                "GET",
                sessionBody.credential,
                undefined,
                signal,
              )) as Array<{
                id: string;
                title: string;
                priority: string;
                version: number;
              }>;
              const persisted = serverTasks.find(
                (t) => t.title === "Verify Electron Task",
              );
              assert.ok(
                persisted,
                "Quick-added task missing from server HTTP readback",
              );
              assert.equal(persisted.priority, "P1");
              assert.equal(persisted.version, 1);

              assert.equal(
                readdirSync(join(scratchEnv.HOME, "user-data")).some((f) =>
                  f.startsWith("credential-"),
                ),
                false,
                "Scratch Electron must never write credential-* files",
              );

              telemetryPayload = {
                installInfo,
                overflow,
                editorState,
                listState,
                diagnosticEvents: diagEvents,
                serverReadback: {
                  profileId: defaultProfile.id,
                  taskId: persisted.id,
                  title: persisted.title,
                  priority: persisted.priority,
                  version: persisted.version,
                },
              };

              const axText = `${JSON.stringify(axElements, null, 2)}\n`;
              const teleText = `${JSON.stringify(telemetryPayload, null, 2)}\n`;
              assertNoSecrets(axText, "ax-tree.json");
              assertNoSecrets(teleText, "telemetry.json");
              writeFileSync(join(evidenceDir, "ax-tree.json"), axText, {
                mode: 0o600,
              });
              writeFileSync(join(evidenceDir, "telemetry.json"), teleText, {
                mode: 0o600,
              });
            },
            async drain() {
              pipe.close();
              try {
                electronChild.stdin?.end("close\n");
              } catch {}
              const exitResult = await Promise.race([
                exited,
                delay(4_000).then(() => null),
              ]);
              if (exitResult === null && electronChild.exitCode === null) {
                await stopGroup(electronPgid, groupEvidence);
              }
              electronMainLines = mainLines;
              await delay(250);
            },
            snapshot: () => ({
              notification: classify().notification,
              running: watch.running,
            }),
            onFinal(final) {
              const { matches, excluded } = classify();
              keychainResult = {
                ...final,
                matchCount: matches.length,
                excludedCount: excluded.length,
                voidCount: matches.length - excluded.length,
              };
            },
          });
        },
        () => stopGroup(watchPgid, groupEvidence),
        () => {
          writeFileSync(join(evidenceDir, "keychain.raw.log"), watch.stdout, {
            mode: 0o600,
          });
          writeFileSync(
            join(evidenceDir, "keychain.json"),
            `${JSON.stringify(keychainResult ?? { verdict: "unknown" }, null, 2)}\n`,
            { mode: 0o600 },
          );
          const mainText = `${electronMainLines.join("\n")}\n`;
          assertNoSecrets(mainText, "electron-main.jsonl");
          assertNoSecrets(electronStderr, "electron-stderr");
          assert.ok(
            electronMainLines.some(
              (l) =>
                l.includes('"kind":"non-showing-window"') &&
                l.includes('"visible":false'),
            ),
            "Expected non-showing-window visible=false confirmation",
          );
          writeFileSync(join(evidenceDir, "electron-main.jsonl"), mainText, {
            mode: 0o600,
          });
        },
      );
    } finally {
      await protectScratch(scratchRoot, async () => {
        await lease.close();
        await stopGroup(serverPgid, groupEvidence);
        for (const pgid of ownedGroups) {
          requireEmptyGroup(pgid);
        }
        if (capturedServerPort > 0) {
          requireReleasedListener(capturedServerPort);
        }
        assert.deepEqual(
          lsofPortPids(14310),
          [],
          "Port 14310 unexpectedly bound after verify-electron teardown",
        );
      });
    }
  });

  assert.equal(
    existsSync(capturedScratchRoot),
    false,
    `Scratch directory survived cleanup: ${capturedScratchRoot}`,
  );
  const expectedArtifacts = [
    "doctor.json",
    screenshotName,
    "telemetry.json",
    "ax-tree.json",
    "electron-main.jsonl",
    "keychain.raw.log",
    "keychain.json",
  ];
  const artifacts: Record<string, number> = {};
  for (const name of expectedArtifacts) {
    const full = join(evidenceDir, name);
    assert.equal(existsSync(full), true, `Missing durable artifact ${full}`);
    const info = statSync(full);
    assert.ok(info.size > 0, `Empty durable artifact ${full}`);
    artifacts[name] = info.size;
  }

  const summary = {
    skill: "verify-electron",
    status: "pass",
    appearance: opts.appearance,
    layout: opts.layout,
    serverPort: capturedServerPort,
    ownedGroups: [...ownedGroups],
    scratchCleaned: !existsSync(capturedScratchRoot),
    artifacts,
    port14310Free: lsofPortPids(14310).length === 0,
  };
  writeFileSync(
    join(evidenceDir, "summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
    { mode: 0o600 },
  );

  process.stdout.write(`PASS; evidence survived cleanup (${evidenceDir})\n`);
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    const message =
      error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(`verify-electron failed: ${message}\n`);
    process.exitCode = 1;
  },
);

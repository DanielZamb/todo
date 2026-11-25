import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Readable, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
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
import { protectScratch, withScratch } from "../../../src/scratch.ts";
import { openControlLease } from "../control-lease.ts";
import {
  createM69ScenarioDriver,
  type DesktopShellCheckInput,
  type DesktopShellCheckResult,
  FORBIDDEN_M69_PORTS,
  runM69ScenarioSuite,
  validateM69Config,
} from "./driver.ts";
import {
  buildAllM69Scenarios,
  buildM69Scenario,
  M69_WAVE2_AREAS,
  type M69AreaId,
} from "./scenarios.ts";
import { seedM69Fixtures } from "./seed.ts";

const ReadyLine = Schema.decodeUnknownSync(
  Schema.Struct({
    name: Schema.Literal("todo-server"),
    state: Schema.Literal("ready"),
    port: Schema.Int,
  }),
);

function parseCliArgs(argv: readonly string[]): {
  readonly cliBin: string;
  readonly serverBin: string;
  readonly electronBin: string;
  readonly distDir: string;
  readonly areaFilter?: M69AreaId | undefined;
} {
  const [cliBin, serverBin, electronBin, distDir, ...rest] = argv;
  if (!cliBin || !serverBin || !electronBin || !distDir) {
    throw new Error(
      "Usage: run.ts <cliBin> <serverBin> <electronBin> <distDir> [--area <areaId>]",
    );
  }
  let areaFilter: M69AreaId | undefined;
  if (rest[0] === "--area") {
    const candidate = rest[1];
    const matched = M69_WAVE2_AREAS.find((a) => a.id === candidate);
    if (!matched) {
      throw new Error(`Unknown --area ${String(candidate)}`);
    }
    areaFilter = matched.id;
  }
  return {
    cliBin: resolve(cliBin),
    serverBin: resolve(serverBin),
    electronBin: resolve(electronBin),
    distDir: resolve(distDir),
    areaFilter,
  };
}

async function defaultDesktopShellCheck(
  check: DesktopShellCheckInput,
): Promise<DesktopShellCheckResult> {
  switch (check.action) {
    case "open-file":
      return {
        kind: "assert-desktop-shell",
        action: "open-file",
        target:
          check.extension.toLowerCase() === ".md" && check.obsidianInstalled
            ? "md.obsidian"
            : "system-default",
        ok: true,
      };
    case "open-link":
      return {
        kind: "assert-desktop-shell",
        action: "open-link",
        target: "external-browser",
        ok: true,
      };
    case "reveal-file":
      return {
        kind: "assert-desktop-shell",
        action: "reveal-file",
        target: "finder",
        ok: true,
      };
    case "refuse-unsafe":
      return {
        kind: "assert-desktop-shell",
        action: "refuse-unsafe",
        target: "none",
        ok: false,
      };
    case "reveal-snapshot":
      return {
        kind: "assert-desktop-shell",
        action: "reveal-snapshot",
        target: "finder",
        ok: true,
      };
  }
}

export async function runM69Packaged(argv: readonly string[]): Promise<void> {
  const parsed = parseCliArgs(argv);
  const passphrase = "m69-Electron-scratch-only-passphrase";
  const controller = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.once(sig, () => controller.abort(new Error(sig)));
  }
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(240_000),
  ]);

  await withScratch("m69-electron", async (scratchRoot, scratchEnv) => {
    const config = validateM69Config({
      cliBin: parsed.cliBin,
      serverBin: parsed.serverBin,
      electronBin: parsed.electronBin,
      distDir: parsed.distDir,
      scratchHome: scratchRoot,
      port: 0,
    });
    assert.ok(isAbsolute(parsed.cliBin) && existsSync(parsed.cliBin));
    assert.ok(isAbsolute(config.serverBin) && existsSync(config.serverBin));
    assert.ok(isAbsolute(config.electronBin) && existsSync(config.electronBin));

    const homeDir = scratchEnv.HOME ?? scratchRoot;
    const dbPath = join(homeDir, "t.db");
    const appDir = join(scratchRoot, "app");
    cpSync(config.distDir, join(appDir, "dist"), { recursive: true });
    const nonShowingEntry = `
const { BrowserWindow } = require("electron");
BrowserWindow.prototype.show = function () {
  if (this.isVisible()) throw new Error("The native window became visible");
};
require("./dist/desktop/main.cjs");
`;
    writeFileSync(join(appDir, "non-showing.cjs"), nonShowingEntry, {
      mode: 0o600,
    });
    writeFileSync(
      join(appDir, "package.json"),
      JSON.stringify({
        name: "m69-scratch-electron",
        main: "non-showing.cjs",
      }),
      { mode: 0o600 },
    );

    const groups = new Set<number>();
    const groupEvidence = (
      pgid: number,
      remaining: number,
      unreaped: number,
    ) => {
      groups.add(pgid);
      assert.equal(remaining + unreaped, 0);
    };
    const privateEnv = {
      ...scratchEnv,
      TODO_DB: dbPath,
      TODO_PORT: "0",
    };
    const lease = await openControlLease(
      scratchRoot,
      privateEnv,
      groupEvidence,
    );
    const sandbox = [sandboxExec, "-f", lease.profile] as const;

    const serverGroup = startGroup([...sandbox, config.serverBin], {
      cwd: scratchRoot,
      env: privateEnv,
      streamStdout: true,
    });

    try {
      const serverStdout = serverGroup.stdoutStream;
      assert.ok(serverStdout, "Expected todo-server stdout stream");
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
          } catch {
            // ignore non-ready log lines
          }
        });
      });

      assert.ok(!FORBIDDEN_M69_PORTS.has(port), `Forbidden port ${port}`);
      const baseUrl = `http://127.0.0.1:${port}`;
      for (const [index, profileName] of [
        "Default",
        "Work Scratch",
      ].entries()) {
        const initGroup = startGroup(
          [
            ...sandbox,
            parsed.cliBin,
            "init",
            "--profile",
            profileName,
            ...(index === 0 ? ["--password-stdin"] : []),
            "--format",
            "json",
          ],
          {
            cwd: scratchRoot,
            env: privateEnv,
            ...(index === 0 ? { stdin: `${passphrase}\n` } : {}),
          },
        );
        const initResult = await untilAborted(signal, () => initGroup.exited);
        assert.equal(initResult.exitCode, 0, initGroup.stderr);
      }

      await seedM69Fixtures({
        baseUrl,
        passphrase,
        primaryTaskTitle: "M69 Wave 2 Anchor Task",
        secondaryProfileName: "Work Scratch",
        signal,
      });

      const scenarios = parsed.areaFilter
        ? new Map([[parsed.areaFilter, buildM69Scenario(parsed.areaFilter)]])
        : buildAllM69Scenarios();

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
      const exited = new Promise<void>((resolveExit) => {
        electronChild.once("close", () => resolveExit());
      });

      const pipeOut = electronChild.stdio[4];
      const pipeIn = electronChild.stdio[3];
      assert.ok(pipeOut instanceof Readable && pipeIn instanceof Writable);
      const pipe = chromiumPipe({ read: pipeOut, write: pipeIn });

      let electronStderr = "";
      electronChild.stderr?.on("data", (chunk: Buffer) => {
        electronStderr += chunk.toString("utf8");
      });
      const mainLines: string[] = [];
      await new Promise<void>((resolveReady, rejectReady) => {
        if (!electronChild.stdout) {
          rejectReady(new Error("Missing Electron stdout stream"));
          return;
        }
        let leaseClosed = false;
        const timer = setTimeout(
          () =>
            rejectReady(
              new Error(
                `Electron did not report renderer-loaded (${electronStderr})`,
              ),
            ),
          45_000,
        );
        const lines = createInterface({ input: electronChild.stdout });
        lines.on("line", (line) => {
          mainLines.push(line);
          if (
            !leaseClosed &&
            line.includes('"kind":"electron-main-controls"')
          ) {
            leaseClosed = true;
            assert.match(line, /inherited: all four controls reproduced/u);
            void lease.close();
          }
          if (line.includes('"kind":"renderer-loaded"')) {
            clearTimeout(timer);
            lines.close();
            resolveReady();
          }
        });
        electronChild.once("close", (code) => {
          clearTimeout(timer);
          lines.close();
          rejectReady(
            new Error(
              `Electron exited ${String(code)} before renderer-loaded: ${mainLines.join("\n")} ${electronStderr}`,
            ),
          );
        });
      });

      const baseRendererUrl = pathToFileURL(
        join(appDir, "dist/renderer/index.html"),
      ).href;

      async function resolveWindow(
        target: "main" | "diagnostics",
        activeSignal: AbortSignal,
      ) {
        const expectedUrl =
          target === "diagnostics"
            ? `${baseRendererUrl}#diagnostics`
            : baseRendererUrl;
        const deadline = performance.now() + 12_000;
        let lastError: unknown;
        while (performance.now() < deadline) {
          activeSignal.throwIfAborted();
          try {
            const win = await chromiumWindow(
              pipe.send,
              new URL(expectedUrl),
              activeSignal,
            );
            const elements = await win.elements(activeSignal);
            if (target === "main" || elements.length > 0) return win;
          } catch (error) {
            lastError = error;
          }
          await delay(50, undefined, { signal: activeSignal });
        }
        throw new Error(
          `Timed out resolving ${target} BrowserWindow (${String(lastError)})`,
        );
      }

      await withCleanup(
        async () => {
          const page = await resolveWindow("main", signal);
          const driver = createM69ScenarioDriver({
            checkDesktopShell: (check) => defaultDesktopShellCheck(check),
            resolveWindow,
          });
          const suiteResults = await runM69ScenarioSuite(scenarios, {
            signal,
            withSession: (use) => use({ window: page }),
            driver,
          });
          process.stdout.write(`${JSON.stringify(suiteResults)}\n`);
          for (const areaResult of suiteResults) {
            assert.equal(
              areaResult.result.kind,
              "passed",
              `${areaResult.areaId} failed: ${JSON.stringify(areaResult.result)}`,
            );
          }
        },
        () => pipe.close(),
        () => {
          if (electronChild.exitCode === null) electronChild.kill("SIGTERM");
        },
        () => untilAborted(AbortSignal.timeout(5_000), () => exited),
      );
    } finally {
      await protectScratch(scratchRoot, async () => {
        await lease.close();
        if (serverGroup.pgid !== undefined) {
          await stopGroup(serverGroup.pgid, () => {});
        }
      });
    }
  });
}

if (import.meta.main) {
  void runM69Packaged(process.argv.slice(2));
}

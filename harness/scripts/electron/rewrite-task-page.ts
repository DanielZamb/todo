import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable, Writable } from "node:stream";
import { setTimeout as pause } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { withCleanup } from "../../src/cleanup-error.mjs";
import { chromiumWindow } from "../../src/electron/chromium.ts";
import {
  type ElectronSession,
  electronDriver,
} from "../../src/electron/driver.ts";
import { chromiumPipe } from "../../src/electron/pipe.ts";
import { untilAborted } from "../../src/process-group.ts";
import { loadScenario } from "../../src/scenario.ts";
import { runScenario, type ScenarioDriver } from "../../src/scenario-runner.ts";
import { waitFor } from "./control-lease.ts";
import {
  captureHistory,
  editorVersionExpression,
  evaluate,
  readEditorVersion,
  readHistoryCapture,
} from "./rewrite-history-observation.ts";
import { rewriteElectronBoundary } from "./rewrite-task-boundary.ts";

const [executable, app, scenarioPath] = process.argv.slice(2);
assert.ok(executable && app && scenarioPath);
const scenario = await loadScenario(scenarioPath);
assert.equal(scenario.boundary, rewriteElectronBoundary);
const home = process.env.HOME;
assert.ok(home);
const report = (data: object) =>
  console.log(JSON.stringify({ boundary: rewriteElectronBoundary, ...data }));
const flags = [
  "--no-sandbox",
  "--disable-gpu",
  "--use-mock-keychain",
  "--remote-debugging-pipe",
  app,
  "--scratch",
];
const child = spawn(executable, flags, {
  stdio: ["pipe", "pipe", "inherit", "pipe", "pipe"],
});
const exit = Promise.withResolvers<{
  exitCode: number | null;
  signal: string | null;
}>();
child.once("error", exit.reject);
child.once("close", (exitCode, signal) => exit.resolve({ exitCode, signal }));
void exit.promise.catch(() => undefined);
report({
  kind: "electron-launch",
  pid: child.pid,
  argv: [executable, ...flags],
});
const [write, read] = [child.stdio[3], child.stdio[4]];
assert.ok(write instanceof Writable && read instanceof Readable);
const pipe = chromiumPipe({ write, read });
if (!child.stdout || !child.stdin) throw new Error("Missing Electron I/O");
const childInput = child.stdin;
childInput.on("error", () => undefined);
const mainRecords: string[] = [];
createInterface({ input: child.stdout }).on("line", (line) => {
  mainRecords.push(line);
  // Product records contain no fixture credentials. Keep the line unchanged.
  report({ kind: "electron-main", line });
});
const recorded = (kind: string) =>
  mainRecords.some((line) => line.includes(`"kind":"${kind}"`));
function alive() {
  return child.exitCode === null && child.signalCode === null;
}
async function awaitRecord(kind: string, signal: AbortSignal) {
  await waitFor(() => recorded(kind) || !alive(), signal);
  assert.ok(recorded(kind), `Electron exited before ${kind}`);
}
const go = Promise.withResolvers<void>();
const gate = createInterface({ input: process.stdin });
gate.once("line", (line) => {
  if (line === "go") go.resolve();
  else go.reject(new Error("Window supervisor withheld permission to drive"));
  gate.close();
  process.stdin.pause();
});
void go.promise.catch(() => undefined);

await withCleanup(
  async () => {
    const ready = AbortSignal.timeout(120_000);
    await awaitRecord("renderer-loaded", ready);
    await untilAborted(ready, () => go.promise);
    const signal = AbortSignal.timeout(35_000);
    const page = await chromiumWindow(
      pipe.send,
      pathToFileURL(join(app, "dist/renderer/index.html")),
      signal,
    );
    const inspect = (expression: string) =>
      evaluate(page.command, expression, signal);
    await inspect(`(() => {
      const diagnostics = [];
      window.__m48Diagnostics = diagnostics;
      window.addEventListener("todo:diagnostic", event => diagnostics.push(event.detail));
      return true;
    })()`);

    const desktop = electronDriver(6_000);
    const driver: ScenarioDriver<ElectronSession> = async (context) => {
      const input = context.input;
      const kind =
        input && typeof input === "object" && "kind" in input
          ? input.kind
          : undefined;
      if (kind === "editor-version") {
        const expected = readEditorVersion(input);
        await desktop({
          ...context,
          input: { kind: "read", role: "region", name: "Edit task" },
        });
        const limit = AbortSignal.any([
          context.signal,
          AbortSignal.timeout(6000),
        ]);
        let text = await evaluate(page.command, editorVersionExpression, limit);
        while (text !== expected.text) {
          await pause(25, undefined, { signal: limit });
          text = await evaluate(page.command, editorVersionExpression, limit);
        }
        return { kind, text };
      }
      if (kind === "capture-history") {
        const { layout } = readHistoryCapture(input);
        return captureHistory({
          command: page.command,
          layout,
          home,
          signal: context.signal,
          report,
        });
      }
      return desktop(context);
    };
    const result = await runScenario(scenario, {
      signal,
      withSession: (use) => use({ window: page }),
      drivers: { electron: driver },
    });
    report({ kind: "scenario", result });
    if (result.kind !== "passed") {
      const elements = (await page.elements(signal)).map(({ role, name }) => ({
        role,
        name,
      }));
      report({ kind: "accessible-state", elements });
      throw new Error(JSON.stringify(result.failure));
    }

    report({
      kind: "product-diagnostics",
      events: await inspect("window.__m48Diagnostics"),
    });

    // The policy exits the scratch app on the attempted navigation.
    const attempt = page.command(
      "Runtime.evaluate",
      {
        expression:
          'setTimeout(() => window.location.assign("https://example.invalid/m48"), 100); true',
      },
      signal,
    );
    await attempt;
    const status = await untilAborted(signal, () => exit.promise);
    assert.deepEqual(status, { exitCode: 1, signal: null });
    assert.ok(
      mainRecords.some(
        (line) =>
          line.includes('"kind":"blocked"') &&
          line.includes('"resource":"navigation"'),
      ),
    );
    report({ kind: "external-navigation-refused", ...status });
  },
  () => pipe.close(),
  () => write.end(),
  () => childInput.end(),
  () => {
    if (alive()) child.kill("SIGTERM");
  },
  async () =>
    report({
      kind: "electron-exit",
      ...(await untilAborted(AbortSignal.timeout(5000), () => exit.promise)),
    }),
  () => gate.close(),
  () => process.stdin.pause(),
);

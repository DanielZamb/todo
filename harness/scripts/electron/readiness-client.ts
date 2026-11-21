import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Readable, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { withCleanup } from "../../src/cleanup-error.mjs";
import {
  chromiumPipe,
  chromiumWindow,
  electronDriver,
  loadScenario,
  runScenario,
} from "../../src/index.ts";
import { untilAborted } from "../../src/process-group.ts";

const boundary =
  "candidate 15 verification host: in-memory credential, host main";
const [executable, entry] = process.argv.slice(2);
assert.ok(executable && entry);
const argv = [
  "--no-sandbox",
  "--disable-gpu",
  "--remote-debugging-pipe",
  "--use-mock-keychain",
  "--enable-logging=stderr",
  "--v=1",
  entry,
];
const report = (data: Record<string, unknown>) =>
  console.log(JSON.stringify({ boundary, ...data }));
report({
  kind: "launch",
  argv: [executable, ...argv],
  logging: process.env.ELECTRON_ENABLE_LOGGING,
});
const hostReady = Promise.withResolvers<void>();
const started = performance.now();
const child = spawn(executable, argv, {
  stdio: ["ignore", "pipe", "inherit", "pipe", "pipe"],
});
const exited = new Promise<{ code: number | null; signal: string | null }>(
  (resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code, signal) => resolve({ code, signal }));
  },
);
void exited.catch(() => undefined);
const output = child.stdio[4];
const input = child.stdio[3];
assert.ok(
  output instanceof Readable && input instanceof Writable && child.stdout,
);
const pipe = chromiumPipe({ read: output, write: input });
const lines = createInterface({ input: child.stdout });
lines.on("line", (line) => {
  process.stdout.write(`${line}\n`);
  if (line.includes('"kind":"renderer-loaded"')) hostReady.resolve();
});
const go = new Promise<void>((resolve, reject) => {
  const stdin = createInterface({ input: process.stdin });
  stdin.once("line", (line) => {
    if (line === "go") resolve();
    else
      reject(new Error("Supervisor withheld permission to drive the renderer"));
    stdin.close();
    process.stdin.pause();
  });
});
void go.catch(() => undefined);

const run = async () => {
  const readiness = AbortSignal.timeout(120_000);
  await untilAborted(readiness, () =>
    Promise.race([
      hostReady.promise,
      exited.then(({ code, signal }) => {
        throw new Error(
          `Host exited before renderer-loaded: ${code ?? signal}`,
        );
      }),
    ]),
  ).catch((cause: unknown) => {
    if (readiness.aborted)
      report({
        kind: "readiness-timeout",
        elapsedMs: Math.round(performance.now() - started),
      });
    throw cause;
  });
  report({ kind: "ready", elapsedMs: Math.round(performance.now() - started) });
  const scenarioSignal = AbortSignal.timeout(22_000);
  await untilAborted(scenarioSignal, () => go);
  const window = await chromiumWindow(
    pipe.send,
    pathToFileURL(resolve(dirname(entry), "../renderer/index.html")),
    scenarioSignal,
  );
  const scenario = await loadScenario(
    new URL("../../fixtures/m1-7/search.json", import.meta.url),
  );
  assert.equal(scenario.boundary, boundary);
  const result = await runScenario(scenario, {
    signal: scenarioSignal,
    drivers: { electron: electronDriver() },
    withSession: (use) => use({ window }),
  });
  report({ kind: "scenario", result });
  assert.equal(result.kind, "passed");
};

await withCleanup(
  run,
  () => pipe.close(),
  () => input.end(),
  () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  },
  async () => {
    const status = await untilAborted(AbortSignal.timeout(4000), () => exited);
    report({ kind: "electron-exit", ...status });
  },
  () => process.stdin.pause(),
);

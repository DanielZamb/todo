import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { chromiumPipe } from "../../../src/electron/pipe.ts";
import { untilAborted } from "../../../src/process-group.ts";
import { observeWindow } from "../m4-9/observe-window.ts";
import { wave1Bench } from "./context.ts";
import { fixtureNames, profileName, seedWave1 } from "./fixture.ts";
import { summarizeWave1Samples } from "./summary.ts";

const [runtime, app, maybeName, batchesArg, repetitionsArg, mode] =
  process.argv.slice(2);
const name = fixtureNames.find((fixture) => fixture === maybeName);
const batches = Number(batchesArg);
const repetitions = Number(repetitionsArg);
const port = Number(process.env.TODO_ELECTRON_SCRATCH_PORT);
assert.ok(
  runtime &&
    app &&
    name &&
    Number.isInteger(port) &&
    port > 0 &&
    ![4310, 14310].includes(port),
);
assert.ok(Number.isInteger(batches) && batches >= 1 && batches <= 5);
assert.ok(
  Number.isInteger(repetitions) && repetitions >= 1 && repetitions <= 25,
);

const signal = AbortSignal.timeout(225_000);
const report = (record: object) =>
  process.stdout.write(`${JSON.stringify(record)}\n`);
const stdin = createInterface({ input: process.stdin });
const lines = stdin[Symbol.asyncIterator]();

async function nextLine(): Promise<string> {
  const { value, done } = await untilAborted(signal, () => lines.next());
  assert.ok(!done);
  return value;
}

try {
  const passphrase = await nextLine();
  assert.match(passphrase, /^[\da-f-]{36}$/u);
  const fixture = await seedWave1(port, passphrase, name, signal, report);
  if (mode === "--preflight") {
    await fixture.secondSignIn();
    await fixture.anchorAfterSignIn();
    process.exit(0);
  }

  const child = spawn(
    runtime,
    [
      "--no-sandbox",
      "--disable-gpu",
      "--use-mock-keychain",
      "--remote-debugging-pipe",
      app,
      "--scratch",
    ],
    { stdio: ["pipe", "pipe", "inherit", "pipe", "pipe"] },
  );
  const exited = new Promise<{
    exitCode: number | null;
    signal: NodeJS.Signals | null;
  }>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (exitCode, exitSignal) =>
      resolve({ exitCode, signal: exitSignal }),
    );
  });
  void exited.catch(() => undefined);

  const output = child.stdio[4];
  const input = child.stdio[3];
  assert.ok(
    output instanceof Readable &&
      input instanceof Writable &&
      child.stdout &&
      child.stdin,
  );
  const pipe = chromiumPipe({ read: output, write: input });
  const ready = Promise.withResolvers<void>();
  createInterface({ input: child.stdout }).on("line", (line) => {
    process.stdout.write(`${line}\n`);
    if (line.includes('"kind":"renderer-loaded"')) ready.resolve();
  });

  try {
    await untilAborted(signal, () =>
      Promise.race([
        Promise.all([
          ready.promise,
          nextLine().then((line) => assert.equal(line, "go")),
        ]),
        exited.then((status) =>
          assert.fail(
            `Window exited before readiness: ${JSON.stringify(status)}`,
          ),
        ),
      ]),
    );
    const win = await observeWindow(
      pipe.send,
      pathToFileURL(join(app, "dist/renderer/index.html")),
      signal,
    );
    await win.fill("Passphrase", passphrase);
    await win.enter();
    const bench = wave1Bench({ win, fixture, report, signal });
    const { samples } = bench;
    await bench.ready("All tasks did not finish its initial query.");
    assert.ok(
      (await win.elements()).some(
        ({ role, name: elementName }) =>
          role === "button" && elementName === `Profile: ${profileName}`,
      ),
    );
    report({ kind: "display", observed: await win.install() });
    await fixture.anchorAfterSignIn();

    for (let batch = 0; batch <= batches; batch++) {
      report({ kind: "batch-request", batch, at: new Date().toISOString() });
      assert.equal(await nextLine(), `batch ${batch}`);
      const count = batch === 0 ? 3 : repetitions;
      for (let iteration = 0; iteration < count; iteration++)
        await bench.iterate({ batch, iteration, warmup: batch === 0 });
      report({ kind: "batch-end", batch, count, at: new Date().toISOString() });
    }

    const summary = summarizeWave1Samples(name, samples);
    report({ kind: "wave1-summary", summary });
    report({
      kind: "renderer-bench-finished",
      totalMeasured: summary.totalMeasured,
      allPass: summary.allPass,
    });
  } finally {
    child.stdin.end("close\n");
    try {
      const status = await untilAborted(
        AbortSignal.timeout(3000),
        () => exited,
      );
      report({ kind: "native-electron-exit", ...status });
      assert.equal(status.exitCode, 0);
    } finally {
      pipe.close();
      input.end();
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }
  }
} finally {
  stdin.close();
  process.stdin.pause();
}

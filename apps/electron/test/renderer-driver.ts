import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { chromiumPipe } from "../../../harness/src/electron/pipe.ts";
import { untilAborted } from "../../../harness/src/process-group.ts";
import { probeRenderer } from "./renderer-probe.ts";

const [executable, appDir, scenario] = process.argv.slice(2);
assert.ok(executable && appDir && process.env.HOME);
const child = spawn(
  executable,
  [
    "--no-sandbox",
    "--disable-gpu",
    "--use-mock-keychain",
    "--remote-debugging-pipe",
    appDir,
    "--scratch",
  ],
  { stdio: ["pipe", "pipe", "inherit", "pipe", "pipe"] },
);
const exited = new Promise<number | null>((resolve, reject) => {
  child.once("error", reject);
  child.once("close", resolve);
});
void exited.catch(() => {});
const output = child.stdio[4];
const input = child.stdio[3];
assert.ok(
  output instanceof Readable &&
    input instanceof Writable &&
    child.stdout &&
    child.stdin,
);
const pipe = chromiumPipe({ read: output, write: input });
const lines: string[] = [];
const ready = Promise.withResolvers<void>();
const readOutput = createInterface({ input: child.stdout });
readOutput.on("line", (line) => {
  lines.push(line);
  process.stdout.write(`${line}\n`);
  if (line.includes('"kind":"renderer-loaded"')) ready.resolve();
});
const stdin = createInterface({ input: process.stdin });
const go = new Promise<void>((resolve, reject) => {
  stdin.once("line", (line) => {
    if (line === "go") resolve();
    else reject(new Error("The isolation supervisor withheld its release."));
  });
});
void go.catch(() => {});

const report = (fields: object) =>
  process.stdout.write(`${JSON.stringify(fields)}\n`);
const write = (line: string) => child.stdin?.write(`${line}\n`);

try {
  const signal = AbortSignal.timeout(23_000);
  await untilAborted(signal, () =>
    Promise.race([
      Promise.all([ready.promise, go]),
      exited.then((exit) => {
        throw new Error(`Electron exited before the caller started: ${exit}`);
      }),
    ]),
  );
  await probeRenderer({
    send: pipe.send,
    entry: pathToFileURL(join(appDir, "dist/renderer/index.html")),
    signal,
    fixture: scenario === "renderer-fixture",
    native: { write, lines, home: process.env.HOME },
    report,
  });
  report({ kind: "renderer-proof-passed", scenario });
} finally {
  write("close");
  try {
    const exitCode = await untilAborted(
      AbortSignal.timeout(3000),
      () => exited,
    );
    report({ kind: "native-electron-exit", exitCode });
    assert.equal(exitCode, 0);
  } finally {
    pipe.close();
    input.end();
    stdin.close();
    process.stdin.pause();
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}

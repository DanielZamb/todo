import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, release } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import type { ChromiumCommands } from "../../../src/electron/chromium.ts";
import { namesTodoFolder } from "../../../src/paths.ts";
import { observeWindow } from "../m4-9/observe-window.ts";
import { wave1Bench } from "./context.ts";
import { fixtureNames, profileName, seedWave1 } from "./fixture.ts";
import { formatWave1MarkdownTable, summarizeWave1Samples } from "./summary.ts";

// The M5-9 journeys on Windows (M9 3bca7668). run.ts needs macOS: sandbox-exec, process groups, the Keychain watch, the frozen macOS
// Electron. This runs the same journeys on the same seeded Tasks and reads the same timings from the app, as a baseline to compare
// Windows builds with. It is not the budget evidence: nothing checks that the machine is quiet, and nothing is frozen.
//
//   bun --no-install harness/scripts/electron/m5-9/windows.ts <electron.exe> <bin> <app> <evidence> ordinary|large <batches> <repetitions>
//
// <bin> holds todo-server.exe, todo.exe and libtodo-sqlite3.dll; <app> is apps/electron with its built dist.

const [runtime, bin, app, evidence, fixtureArg, batchesArg, repetitionsArg] =
  process.argv.slice(2);
const name = fixtureNames.find((fixture) => fixture === fixtureArg);
const batches = Number(batchesArg);
const repetitions = Number(repetitionsArg);
assert.equal(process.platform, "win32", "Run m5-9/run.ts on macOS.");
assert.ok(name && runtime && bin && app && evidence);
for (const path of [runtime, bin, app, evidence]) {
  assert.ok(isAbsolute(path), `Not an absolute path: ${path}`);
  assert.ok(!namesTodoFolder(path), `This is an owner's Todo folder: ${path}`);
}
assert.ok(Number.isInteger(batches) && batches >= 1 && batches <= 5);
assert.ok(
  Number.isInteger(repetitions) && repetitions >= 1 && repetitions <= 25,
);

const signal = AbortSignal.timeout(600_000);
const home = join(evidence, `run-${randomUUID()}`);
const userData = join(home, "user-data");
for (const folder of ["roaming", "local", "tmp", "user-data"])
  mkdirSync(join(home, folder), { recursive: true });
const database = join(home, "data", "t.db");
const env = {
  SystemRoot: process.env.SystemRoot,
  PATH: process.env.PATH,
  HOME: home,
  USERPROFILE: home,
  APPDATA: join(home, "roaming"),
  LOCALAPPDATA: join(home, "local"),
  TEMP: join(home, "tmp"),
  TMP: join(home, "tmp"),
  TODO_DB: database,
  TODO_ELECTRON_DISABLE_OS_SHELL: "1",
  TODO_BENCH_HOME: home,
};
// Windows gives Electron the account's real folders whatever the environment says, so the app is told the scratch ones before it starts.
const preload = join(home, "scratch-home.cjs");
writeFileSync(
  preload,
  `const { app } = require("electron");
const { join } = require("node:path");
const home = process.env.TODO_BENCH_HOME;
if (!home) throw new Error("No scratch home.");
app.setPath("home", home);
app.setPath("appData", join(home, "roaming"));
app.setPath("userData", join(home, "user-data"));
app.setPath("sessionData", join(home, "user-data"));
app.setPath("temp", join(home, "tmp"));
`,
);

const records: string[] = [];
const report = (record: object) => {
  records.push(JSON.stringify(record));
};

function ended(child: ChildProcess) {
  return new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const done = ended(child);
  child.kill();
  await done;
}

async function startServer() {
  const child = spawn(join(bin ?? "", "todo-server.exe"), [], {
    env: { ...env, TODO_PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const early = ended(child).then((code) => {
    throw new Error(`The server ended with ${code} before it was ready.`);
  });
  early.catch(() => undefined);
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  const first = await Promise.race([lines.next(), early]);
  const { state, port, build } = JSON.parse(first.value ?? "{}");
  assert.equal(state, "ready");
  return { child, port: Number(port), build };
}

async function todo(args: readonly string[], input: string) {
  const child = spawn(join(bin ?? "", "todo.exe"), args, {
    env,
    stdio: ["pipe", "ignore", "inherit"],
  });
  const done = ended(child);
  child.stdin.end(input);
  assert.equal(await done, 0, `todo ${args[0]} failed`);
}

/** The DevTools socket of the whole browser, which `chromiumWindow` attaches to the page through. */
async function browserCommands() {
  const file = join(userData, "DevToolsActivePort");
  let address: string[] = [];
  while (address.length < 2) {
    signal.throwIfAborted();
    await delay(50);
    try {
      address = readFileSync(file, "utf8").split("\n");
    } catch {
      // Not written yet.
    }
  }
  const socket = new WebSocket(`ws://127.0.0.1:${address[0]}${address[1]}`);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let id = 0;
  const waiting = new Map<
    number,
    ReturnType<typeof Promise.withResolvers<unknown>>
  >();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(String(data));
    const reply = waiting.get(message.id);
    if (!reply) return;
    waiting.delete(message.id);
    if (message.error) reply.reject(new Error(JSON.stringify(message.error)));
    else reply.resolve(message.result);
  };
  socket.onclose = () => {
    for (const reply of waiting.values())
      reply.reject(new Error("The window is gone."));
    waiting.clear();
  };
  const send: ChromiumCommands = (method, params, aborted, sessionId) => {
    aborted.throwIfAborted();
    const reply = Promise.withResolvers<unknown>();
    waiting.set(++id, reply);
    socket.send(JSON.stringify({ id, method, params, sessionId }));
    return reply.promise;
  };
  return { send, close: () => socket.close() };
}

const server = await startServer();
let window: ChildProcess | undefined;
try {
  const passphrase = randomUUID();
  await todo(
    ["init", "--profile", profileName, "--password-stdin"],
    `${passphrase}\n`,
  );
  const fixture = await seedWave1(
    server.port,
    passphrase,
    name,
    signal,
    report,
  );
  window = spawn(runtime, ["-r", preload, "--remote-debugging-port=0", app], {
    env,
    stdio: ["ignore", "ignore", "ignore"],
  });
  const browser = await browserCommands();
  const entry = pathToFileURL(join(app, "dist/renderer/index.html"));
  // An observer holds on to the document it first saw, so one from before the page finished loading is of no use.
  const signInPage = async () => {
    const view = await observeWindow(browser.send, entry, signal);
    const loaded = await view.query(`document.readyState === "complete"`);
    const elements = await view.elements();
    return loaded && elements.some((item) => item.name === "Passphrase")
      ? view
      : undefined;
  };
  let view = await signInPage().catch(() => undefined);
  while (!view) {
    await delay(100, undefined, { signal });
    view = await signInPage().catch(() => undefined);
  }
  await view.fill("Passphrase", passphrase);
  await view.enter();
  const bench = wave1Bench({ win: view, fixture, report, signal });
  await bench.ready("All tasks did not finish its initial query.");
  report({ kind: "display", observed: await view.install() });
  await fixture.anchorAfterSignIn();
  try {
    for (let batch = 0; batch <= batches; batch++) {
      const count = batch === 0 ? 3 : repetitions;
      for (let iteration = 0; iteration < count; iteration++)
        await bench.iterate({ batch, iteration, warmup: batch === 0 });
    }
  } finally {
    writeFileSync(
      join(home, "records.jsonl"),
      records.map((line) => `${line}\n`).join(""),
    );
  }
  const summary = summarizeWave1Samples(name, bench.samples);
  const host = {
    build: server.build,
    windows: release(),
    processor: cpus()[0]?.model.trim(),
    threads: cpus().length,
  };
  const text = `${formatWave1MarkdownTable(summary)}\n- Host: ${JSON.stringify(host)}\n`;
  writeFileSync(
    join(evidence, `${name}.json`),
    `${JSON.stringify({ host, summary }, null, 2)}\n`,
  );
  writeFileSync(join(evidence, `${name}.md`), text);
  console.log(text);
  browser.close();
} finally {
  if (window) await stop(window);
  await stop(server.child);
}

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { cpus, release } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { Readable, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromiumPipe } from "../../../src/electron/pipe.ts";
import { sandboxExec } from "../../../src/isolation.ts";
import { namesTodoFolder } from "../../../src/paths.ts";
import { stopGroup, untilAborted } from "../../../src/process-group.ts";
import { withScratch } from "../../../src/scratch.ts";
import {
  hostLoad,
  measurePhase,
  type PhaseUsage,
  processTree,
} from "../../normal-load/host.ts";
import { startScratchServer } from "../../normal-load/scratch-server.ts";
import { observeWindow } from "../m4-9/observe-window.ts";
import { wave1Bench } from "./context.ts";
import { fixtureNames, profileName, seedWave1 } from "./fixture.ts";
import { formatWave1MarkdownTable, summarizeWave1Samples } from "./summary.ts";

// The M5-9 journeys on a Mac in ordinary use. run.ts is the budget evidence and still refuses to start unless nobody has touched the
// machine for five minutes; this one never asks. It runs the same journeys on the same seeded Tasks, reads the same timings from the
// app, and writes down what else the machine was doing and what the server and the window cost: at rest, with the window open, with
// Diagnostics open and while the journeys run.
//
//   bun --no-install harness/scripts/electron/m5-9/normal-load.ts <electron> <bin> <dist> <evidence> ordinary|large <batches> <repetitions> [<idle seconds>]
//
// <bin> holds todo-server, todo and libtodo-sqlite3.dylib; <dist> is a built apps/electron/dist. The window opens without taking the
// focus. It may be covered by the windows of the person at the machine, so Chromium is told not to slow a covered window down.

const [
  runtime,
  bin,
  dist,
  evidence,
  fixtureArg,
  batchesArg,
  repetitionsArg,
  idleArg = "10",
] = process.argv.slice(2);
const name = fixtureNames.find((fixture) => fixture === fixtureArg);
const batches = Number(batchesArg);
const repetitions = Number(repetitionsArg);
const idleMs = Number(idleArg) * 1000;
assert.equal(process.platform, "darwin", "Run m5-9/windows.ts on Windows.");
assert.ok(name && runtime && bin && dist && evidence);
for (const path of [runtime, bin, dist, evidence]) {
  assert.ok(isAbsolute(path), `Not an absolute path: ${path}`);
  assert.ok(!namesTodoFolder(path), `This is an owner's Todo folder: ${path}`);
}
assert.ok(Number.isInteger(batches) && batches >= 1 && batches <= 5);
assert.ok(
  Number.isInteger(repetitions) && repetitions >= 1 && repetitions <= 25,
);
assert.ok(idleMs >= 1000 && idleMs <= 60_000);

const signal = AbortSignal.timeout(600_000);
const records: string[] = [];
const report = (record: object) => {
  records.push(JSON.stringify(record));
};
const inactiveEntry = `
const { BrowserWindow } = require("electron");
BrowserWindow.prototype.show = function () { this.showInactive(); };
require("./dist/desktop/main.cjs");
`;

await withScratch("m59-load", async (root, env) => {
  const server = await startScratchServer({
    root,
    env,
    name: "home",
    bin,
    profileName,
  });
  const app = join(root, "app");
  cpSync(dist, join(app, "dist"), { recursive: true });
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({ name: "todo-rewrite-harness", main: "inactive.cjs" }),
  );
  writeFileSync(join(app, "inactive.cjs"), inactiveEntry);

  // Electron's scratch mode starts only after it has seen its own sandbox refuse a reserved port, an outside address and two folders.
  // The folders it tries are two of this run's own, refused by the same kind of rule that refuses the real ones, so that nothing here
  // even asks for the Todo in use on this machine.
  const refused = ["refused-legacy", "refused-current"].map((folder) =>
    join(root, folder),
  );
  const profile = join(root, "electron.sb");
  copyFileSync(server.profile, profile);
  for (const folder of refused) {
    mkdirSync(folder, { mode: 0o700 });
    appendFileSync(
      profile,
      `(deny file-read* file-write* (subpath ${JSON.stringify(folder)}))\n`,
    );
  }
  const node = Bun.which("node");
  assert.ok(node);
  const controls = {
    command: node,
    args: [
      fileURLToPath(new URL("../../isolation-controls.mjs", import.meta.url)),
      "inherited",
      profile,
      `.harness-missing-${randomUUID()}`,
      String(server.port),
      ...refused,
      "present",
    ],
  };

  const phases: PhaseUsage[] = [];
  let electron: number | undefined;
  const measure = async (phase: string, work: () => Promise<unknown>) => {
    const usage = await measurePhase(
      phase,
      {
        server: () => [server.pid],
        electron: () => (electron === undefined ? [] : processTree(electron)),
      },
      work,
    );
    phases.push(usage);
    console.log(JSON.stringify(usage));
  };
  const idle = () => delay(idleMs, undefined, { signal });
  const loadBefore = hostLoad();

  try {
    const fixture = await seedWave1(
      server.port,
      server.passphrase,
      name,
      signal,
      report,
    );
    await delay(2000);
    await measure("no window, idle", idle);

    const child = spawn(
      sandboxExec,
      [
        "-f",
        profile,
        runtime,
        "--no-sandbox",
        "--disable-gpu",
        "--use-mock-keychain",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--remote-debugging-pipe",
        app,
        "--scratch",
      ],
      {
        cwd: root,
        detached: true,
        env: {
          ...server.env,
          TMPDIR: env.TMPDIR,
          CFFIXED_USER_HOME: server.home,
          TODO_ELECTRON_SCRATCH_PORT: String(server.port),
          TODO_ELECTRON_CONTROLS: JSON.stringify(controls),
        },
        stdio: ["pipe", "pipe", "pipe", "pipe", "pipe"],
      },
    );
    electron = child.pid;
    assert.ok(electron);
    let errors = "";
    child.stderr?.on("data", (chunk) => {
      errors += chunk;
    });
    const exited = new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    void exited.catch(() => undefined);
    const [, , , input, output] = child.stdio;
    assert.ok(input instanceof Writable && output instanceof Readable);
    assert.ok(child.stdin && child.stdout);
    const pipe = chromiumPipe({ read: output, write: input });
    const loaded = Promise.withResolvers<void>();
    createInterface({ input: child.stdout }).on("line", (line) => {
      records.push(line);
      if (line.includes('"kind":"renderer-loaded"')) loaded.resolve();
    });
    try {
      await untilAborted(signal, () =>
        Promise.race([
          loaded.promise,
          exited.then((code) =>
            assert.fail(
              `The window ended with ${code} before it was ready: ${errors}`,
            ),
          ),
        ]),
      );
      const win = await observeWindow(
        pipe.send,
        pathToFileURL(join(app, "dist/renderer/index.html")),
        signal,
      );
      await win.fill("Passphrase", server.passphrase);
      await win.enter();
      const bench = wave1Bench({ win, fixture, report, signal });
      await bench.ready("All tasks did not finish its initial query.");
      await delay(3000);
      await measure("window open, idle", idle);

      await win.query("(window.todo.diagnostics.openWindow(), true)");
      await delay(3000);
      await measure("Diagnostics open", idle);
      const { targetInfos } = (await pipe.send(
        "Target.getTargets",
        {},
        signal,
      )) as { targetInfos: { targetId: string; url: string }[] };
      const diagnostics = targetInfos.filter(({ url }) =>
        url.endsWith("#diagnostics"),
      );
      assert.equal(diagnostics.length, 1, "Diagnostics did not open.");
      for (const { targetId } of diagnostics)
        await pipe.send("Target.closeTarget", { targetId }, signal);
      await delay(2000);

      const display = await win.install();
      report({ kind: "display", observed: display });
      await fixture.anchorAfterSignIn();
      await measure("Wave 1 journeys", async () => {
        for (let batch = 0; batch <= batches; batch++) {
          const count = batch === 0 ? 3 : repetitions;
          for (let iteration = 0; iteration < count; iteration++)
            await bench.iterate({ batch, iteration, warmup: batch === 0 });
        }
      });
      await delay(1000);
      await measure("window open, idle after the journeys", idle);

      const summary = summarizeWave1Samples(name, bench.samples);
      const wave1Samples = bench.samples.length;
      const write = (unsearchedPicker?: typeof summary) => {
        const host = {
          macos: release(),
          processor: cpus()[0]?.model.trim(),
          threads: cpus().length,
          before: loadBefore,
          after: hostLoad(),
          display,
        };
        writeFileSync(
          join(evidence, `${name}.json`),
          `${JSON.stringify({ host, phases, summary, unsearchedPicker }, null, 2)}\n`,
          { mode: 0o600 },
        );
        const table = [summary, ...(unsearchedPicker ? [unsearchedPicker] : [])]
          .map(formatWave1MarkdownTable)
          .join("\n");
        writeFileSync(join(evidence, `${name}.md`), table, { mode: 0o600 });
        return table;
      };
      // Kept even if the picker's own run fails.
      write();
      for (let iteration = -1; iteration < repetitions; iteration++)
        await bench.unsearchedPicker({
          batch: 0,
          iteration,
          warmup: iteration < 0,
        });
      const unsearchedPicker = summarizeWave1Samples(
        `${name}, Dependency picker without a search`,
        bench.samples.slice(wave1Samples),
      );
      console.log(write(unsearchedPicker));
    } finally {
      child.stdin.end("close\n");
      await Promise.race([exited, delay(3000)]);
      pipe.close();
      input.end();
      await stopGroup(electron);
    }
  } finally {
    writeFileSync(
      join(evidence, `${name}.records.jsonl`),
      records.map((line) => `${line}\n`).join(""),
      { mode: 0o600 },
    );
    await server.stop();
  }
});

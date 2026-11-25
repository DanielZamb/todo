import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { chromiumPipe } from "../../../src/electron/pipe.ts";
import { untilAborted } from "../../../src/process-group.ts";
import {
  editorExpression,
  listExpression,
  observeWindow,
} from "../m4-9/observe-window.ts";
import { fixtureNames, profileName, seedWave1 } from "./fixture.ts";
import {
  runWave1Iteration,
  type Wave1JourneyContext,
  type Wave1SampleMeta,
} from "./journeys.ts";
import {
  activeViewExpression,
  type InteractionSpec,
  wave1Selectors as s,
  wave1Interactions as w,
} from "./selectors.ts";
import { summarizeWave1Samples, type Wave1Sample } from "./summary.ts";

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

async function waitForCondition(
  test: () => Promise<boolean>,
  message: string,
  timeoutMs = 9000,
) {
  const stop = performance.now() + timeoutMs;
  do {
    if (await test()) return;
    await delay(20, undefined, { signal });
  } while (performance.now() < stop);
  assert.fail(message);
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

  const samples: Wave1Sample[] = [];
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
    const waitListReady = (label: string) =>
      waitForCondition(async () => {
        const view = await win.query(listExpression);
        return (
          view !== null &&
          typeof view === "object" &&
          "busy" in view &&
          view.busy === "false"
        );
      }, label);

    await waitListReady("All tasks did not finish its initial query.");
    assert.ok(
      (await win.elements()).some(
        ({ role, name: elementName }) =>
          role === "button" && elementName === `Profile: ${profileName}`,
      ),
    );
    report({ kind: "display", observed: await win.install() });
    await fixture.anchorAfterSignIn();

    let lastEvent = 0;
    let lastInput = 0;
    const pending = { inventory_id: "", subtype: "", sequence: 0 };

    async function interactCategory(
      journey: string,
      sample: Wave1SampleMeta,
      spec: InteractionSpec,
      run: () => Promise<void>,
    ) {
      pending.inventory_id = spec.inventory_id;
      pending.subtype = spec.subtype;
      pending.sequence = lastEvent;
      const driverStart = performance.now();
      await run();
      const driverDispatched = performance.now();
      const end = await win.waitCategory(
        spec.inventory_id,
        spec.subtype,
        lastEvent,
      );
      const driverReceived = performance.now();
      assert.ok(
        end &&
          typeof end === "object" &&
          "sequence" in end &&
          typeof end.sequence === "number",
        `Unobserved ${spec.inventory_id}:${spec.subtype} End`,
      );
      const events = await win.query(
        `window.m49.events.filter(event => event.sequence > ${lastEvent})`,
      );
      const inputs = await win.query(
        `({ count: window.m49.input.length, events: window.m49.input.slice(${lastInput}) })`,
      );
      assert.ok(
        inputs &&
          typeof inputs === "object" &&
          "count" in inputs &&
          typeof inputs.count === "number",
      );
      assert.ok(Array.isArray(events));
      lastInput = inputs.count;
      lastEvent = end.sequence;
      const joined = events.filter(
        (event) =>
          event &&
          typeof event === "object" &&
          "action_id" in event &&
          "action_id" in end &&
          event.action_id === end.action_id &&
          "trace_id" in event &&
          "trace_id" in end &&
          event.trace_id === end.trace_id,
      );
      const observedCount = joined.filter(
        (event) =>
          event &&
          typeof event === "object" &&
          "name" in event &&
          event.name === "ui.input.observed",
      ).length;
      const committedCount = joined.filter(
        (event) =>
          event &&
          typeof event === "object" &&
          "name" in event &&
          event.name === "ui.result.committed" &&
          "render_stage" in event &&
          event.render_stage === "layout_complete",
      ).length;
      const outcome =
        "outcome" in end && typeof end.outcome === "string"
          ? end.outcome
          : "unknown";
      const durationMs =
        "duration_ms" in end && typeof end.duration_ms === "number"
          ? end.duration_ms
          : null;
      report({
        kind: "interaction",
        journey,
        ...sample,
        inventory_id: spec.inventory_id,
        subtype: spec.subtype,
        driverStart,
        driverDispatched,
        driverReceived,
        end,
        events,
        inputs,
        joined,
      });
      assert.equal(
        observedCount,
        1,
        `${spec.inventory_id}:${spec.subtype} expected 1 ui.input.observed`,
      );
      assert.equal(
        committedCount,
        1,
        `${spec.inventory_id}:${spec.subtype} expected 1 layout_complete`,
      );
      assert.equal(
        outcome,
        "completed",
        `${spec.inventory_id}:${spec.subtype} outcome=${outcome}`,
      );
      samples.push({
        journey,
        inventory_id: spec.inventory_id,
        subtype: spec.subtype,
        batch: sample.batch,
        iteration: sample.iteration,
        warmup: sample.warmup,
        outcome,
        duration_ms: durationMs,
        driverMs: driverReceived - driverDispatched,
      });
    }

    const journeyCtx: Wave1JourneyContext = {
      win,
      fixture,
      seriesPreset: "daily",
      interactCategory,
      waitForCondition,
      waitListReady,
      async checkHeading(expected) {
        await waitForCondition(async () => {
          const state = await win.query(activeViewExpression);
          return (
            state !== null &&
            typeof state === "object" &&
            "heading" in state &&
            state.heading === expected
          );
        }, `View heading did not become ${expected}`);
      },
      async openTask(journey, sample, title) {
        await waitForCondition(async () => {
          const view = (await win.query(listExpression)) as {
            busy: string | null;
            rows: { title: string }[];
          } | null;
          return Boolean(
            view &&
              view.busy === "false" &&
              view.rows.some((row) => row.title === title),
          );
        }, `Task row "${title}" not ready before openTask`);
        await win.query(`(() => {
          const btn = document.querySelector(${JSON.stringify(
            `${s.listRegion} .task-open[aria-label="Open ${title}"]`,
          )});
          btn?.scrollIntoView({ block: "center" });
          btn?.getBoundingClientRect();
          return Boolean(btn);
        })()`);
        await waitForCondition(async () => {
          const elements = await win.elements();
          return elements.some(
            (el) => el.role === "button" && el.name === `Open ${title}`,
          );
        }, `Task button "Open ${title}" did not expose in AXTree after scroll`);
        await interactCategory(journey, sample, w.selectTask, () =>
          win.click("button", `Open ${title}`, s.listRegion),
        );
        await waitForCondition(async () => {
          const editor = await win.query(editorExpression);
          return (
            editor !== null &&
            typeof editor === "object" &&
            "title" in editor &&
            editor.title === title
          );
        }, `Editor did not open for ${title}`);
      },
      async closeEditor(journey, sample) {
        await interactCategory(journey, sample, w.closeInspector, () =>
          win.click("button", "Back to tasks", s.editorRegion),
        );
        await waitForCondition(
          async () => (await win.query(editorExpression)) === null,
          "Editor did not close cleanly",
        );
      },
    };

    for (let batch = 0; batch <= batches; batch++) {
      report({ kind: "batch-request", batch, at: new Date().toISOString() });
      assert.equal(await nextLine(), `batch ${batch}`);
      const count = batch === 0 ? 3 : repetitions;
      for (let iteration = 0; iteration < count; iteration++) {
        let journey = "";
        const sample = { batch, iteration, warmup: batch === 0 };
        try {
          await runWave1Iteration(journeyCtx, sample, (nameNow) => {
            journey = nameNow;
          });
        } catch (error) {
          report({
            kind: "journey-error",
            ...sample,
            journey,
            pending,
            error: String(error),
            events: await win
              .query("window.m49.events.slice(-40)")
              .catch(() => null),
            inputs: await win
              .query(`window.m49.input.slice(${lastInput})`)
              .catch(() => null),
          });
          throw error;
        }
      }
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

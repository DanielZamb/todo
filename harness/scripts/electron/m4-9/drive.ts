import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { chromiumPipe } from "../../../src/electron/pipe.ts";
import { untilAborted } from "../../../src/process-group.ts";
import { listWindow, readWholeList, revealRow } from "../whole-list.ts";
import {
  type Edit,
  editorTask,
  fixtureNames,
  profileName,
  seed,
  type Task,
} from "./fixture.ts";
import {
  editorExpression,
  interactions as i,
  listExpression,
  observeWindow,
} from "./observe-window.ts";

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
async function nextLine() {
  const { value, done } = await untilAborted(signal, () => lines.next());
  assert.ok(!done);
  return value;
}
async function waitFor(test: () => Promise<boolean>, message: string) {
  const stop = performance.now() + 9000;
  do {
    if (await test()) return;
    await delay(20, undefined, { signal });
  } while (performance.now() < stop);
  assert.fail(message);
}
try {
  const passphrase = await nextLine();
  assert.match(passphrase, /^[\da-f-]{36}$/u);
  const fixture = await seed(port, passphrase, name, signal, report);
  if (mode === "--replay-preflight") {
    await fixture.secondSignIn();
    await fixture.anchorAfterSignIn();
    for (const count of [3, 24, 24, 24])
      await fixture.verifyEdits(await fixture.controlWrites(count));
    await fixture.expectExpiredOrigin();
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
    child.once("close", (exitCode, signal) => resolve({ exitCode, signal }));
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
  const edits: Edit[] = [];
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
    await waitFor(async () => {
      const view = await win.query(listExpression);
      return view !== null && (view as { busy: string }).busy === "false";
    }, "All tasks did not finish its initial query.");
    assert.ok(
      (await win.elements()).some(
        ({ role, name }) =>
          role === "button" && name === `Profile: ${profileName}`,
      ),
    );
    report({ kind: "display", observed: await win.install() });
    const rowsById = new Map(fixture.created.map((task) => [task.id, task]));
    const selectionTasks = fixture.created.slice(0, 2);
    const initialEdit = fixture.created[2];
    assert.ok(initialEdit && selectionTasks.length === 2);
    let editTask: Task = initialEdit;
    const list = ".task-search-result";
    const rows = listWindow(win.query, listExpression);
    const editor = ".task-editor";
    function expectedRows(ids: readonly string[]) {
      return ids.map((id) => {
        const row = rowsById.get(id);
        assert.ok(row);
        return { id, title: row.title, status: row.status };
      });
    }
    async function checkList(ids: readonly string[]) {
      const actual = await readWholeList(rows);
      assert.deepEqual(actual, {
        busy: "false",
        alert: null,
        rows: expectedRows(ids),
      });
      return actual;
    }
    async function checkEditor(expected: Edit) {
      const actual = await win.query(editorExpression);
      assert.deepEqual(actual, {
        ...editorTask(expected),
        status: "open",
        formBusy: "false",
      });
      return actual;
    }

    let lastEvent = 0;
    let lastInput = 0;
    const pending = { subtype: "", sequence: 0 };
    async function interact(subtype: string, run: () => Promise<void>) {
      pending.subtype = subtype;
      pending.sequence = lastEvent;
      const driverStart = performance.now();
      await run();
      const driverDispatched = performance.now();
      const end = await win.wait(subtype, lastEvent);
      const driverReceived = performance.now();
      assert.ok(
        end &&
          typeof end === "object" &&
          "sequence" in end &&
          typeof end.sequence === "number",
        `Unobserved ${subtype} End`,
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
      report({
        kind: "interaction",
        subtype,
        driverStart,
        driverDispatched,
        driverReceived,
        end,
        events,
        inputs,
        joined,
      });
      assert.equal(
        joined.filter(
          (event) =>
            event &&
            typeof event === "object" &&
            "name" in event &&
            event.name === "ui.input.observed",
        ).length,
        1,
      );
      assert.equal(
        joined.filter(
          (event) =>
            event &&
            typeof event === "object" &&
            "name" in event &&
            event.name === "ui.result.committed" &&
            "render_stage" in event &&
            event.render_stage === "layout_complete",
        ).length,
        1,
      );
      assert.ok("outcome" in end);
      assert.equal(end.outcome, "completed");
    }
    const open = async (title: string) => {
      assert.ok(await revealRow(rows, title), `No row for ${title}`);
      await interact(i.open, () => win.click("button", `Open ${title}`, list));
    };
    const back = () =>
      interact(i.back, () => win.click("button", "Back to tasks", editor));

    await checkList(fixture.all);
    await fixture.anchorAfterSignIn();
    let checkpointIndex = 0;
    for (let batch = 0; batch <= batches; batch++) {
      report({ kind: "batch-request", batch, at: new Date().toISOString() });
      assert.equal(await nextLine(), `batch ${batch}`);
      const count = batch === 0 ? 3 : repetitions;
      for (let iteration = 0; iteration < count; iteration++) {
        let journey = "";
        const sample = { batch, iteration, warmup: batch === 0 };
        try {
          journey = "selection";
          const selected = selectionTasks[(batch + iteration) % 2];
          assert.ok(selected);
          report({
            kind: "journey-start",
            ...sample,
            journey,
            expected: editorTask(selected),
          });
          await open(selected.title);
          report({
            kind: "journey-end",
            ...sample,
            journey,
            outcome: "completed",
            actual: await checkEditor(selected),
          });
          await back();

          journey = "edit";
          const next: Task = {
            ...editTask,
            title: `Bench 0002 edit ${String(edits.length + 1).padStart(3, "0")}`,
            version: editTask.version + 1,
          };
          report({
            kind: "journey-start",
            ...sample,
            journey,
            before: editorTask(editTask),
            expected: editorTask(next),
          });
          const driverJourneyStart = performance.now();
          await open(editTask.title);
          await interact(i.title, () => win.fill("Title", next.title, editor));
          await interact(i.save, () =>
            win.click("button", "Save changes", editor),
          );
          const driverJourneyObserved = performance.now();
          const actual = await checkEditor(next);
          editTask = next;
          rowsById.set(next.id, next);
          edits.push(editorTask(next));
          report({
            kind: "journey-end",
            ...sample,
            journey,
            outcome: "rendered",
            actual,
            driverJourneyStart,
            driverJourneyObserved,
          });
          await back();

          journey = "filter";
          // The I06 text search that precedes Chip commit is outside the I05 sample.
          await interact(i.query, () =>
            win.fill("Search tasks", "p1", ".task-search"),
          );
          report({
            kind: "journey-start",
            ...sample,
            journey,
            expected: fixture.priority,
          });
          await interact(i.filter, () => win.enter());
          report({
            kind: "journey-end",
            ...sample,
            journey,
            outcome: "completed",
            actual: await checkList(fixture.priority),
          });
          await interact(i.clear, () =>
            win.click("button", "Clear filters", ".task-search"),
          );
          await checkList(fixture.all);
        } catch (error) {
          report({
            kind: "journey-error",
            ...sample,
            journey,
            pending,
            error: String(error),
            events: await win
              .query(`window.m49.events.slice(-40)`)
              .catch(() => null),
            inputs: await win
              .query(`window.m49.input.slice(${lastInput})`)
              .catch(() => null),
          });
          throw error;
        }
      }
      report({ kind: "batch-end", batch, count, at: new Date().toISOString() });
      await fixture.verifyEdits(edits.slice(checkpointIndex));
      checkpointIndex = edits.length;
    }
    report({ kind: "renderer-bench-finished", edits: edits.length });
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

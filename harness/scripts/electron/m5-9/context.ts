import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import {
  editorExpression,
  listExpression,
  type observeWindow,
} from "../m4-9/observe-window.ts";
import { listWindow, revealRow } from "../whole-list.ts";
import type { SeededWave1 } from "./fixture.ts";
import {
  runUnsearchedPicker,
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
import type { Wave1Sample } from "./summary.ts";

/** Runs the Wave 1 journeys in one signed-in window and collects what the app says each interaction took. */
export function wave1Bench({
  win,
  fixture,
  report,
  signal,
}: {
  readonly win: Awaited<ReturnType<typeof observeWindow>>;
  readonly fixture: SeededWave1;
  readonly report: (record: object) => void;
  readonly signal: AbortSignal;
}) {
  const samples: Wave1Sample[] = [];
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
      await waitListReady(`Task list still busy before opening "${title}"`);
      assert.ok(
        await revealRow(listWindow(win.query, listExpression), title),
        `Task row "${title}" is not in the list`,
      );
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

  return {
    samples,
    ready: waitListReady,
    unsearchedPicker: (sample: Wave1SampleMeta) =>
      runUnsearchedPicker(journeyCtx, sample),
    async iterate(sample: Wave1SampleMeta) {
      let journey = "";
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
    },
  };
}

import { CONTRACT_ID } from "@todo/contract";
import { type DiagnosticEvent, DiagnosticRunId } from "@todo/profiler";
import { createClientProfiler, type TaskQuery } from "../src/index.ts";
import { matching } from "../test/query-pipeline-cases.ts";
import {
  beforeClock,
  frame,
  full,
  openFeed,
  setup,
  snapshotAt,
  task,
  work,
} from "../test/sync-fixture.ts";
import { literal, verifySearchConformance } from "./query-conformance.ts";

declare const TODO_BUILD_ID: string;
const output = document.createElement("pre");
const input = document.createElement("button");
input.textContent = "Run Task query";
document.body.append(input, output);
try {
  const result = await verifySearchConformance();
  const layouts = result.failures.length === 0 ? await observeLayouts() : [];
  console.log(
    `M3-9 ${JSON.stringify({ ...result, browser: navigator.userAgent, boundary: "controlled Electron renderer DOM layout", layouts })}`,
  );
} catch (error) {
  console.log(
    `M3-9 ${JSON.stringify({ browser: navigator.userAgent, failures: [String(error)] })}`,
  );
}

async function observeLayouts() {
  const observations: DiagnosticEvent[] = [];
  const profiler = createClientProfiler({
    run: {
      run_id: DiagnosticRunId.make(crypto.randomUUID()),
      process_role: "electron.renderer",
      build_id: TODO_BUILD_ID,
      contract_id: CONTRACT_ID,
      mode: "full",
      input_kind: "unknown",
      workload: "warm",
    },
    observe: (event) => observations.push(event),
  });
  const day = { kind: "date", date: beforeClock.day } as const;
  const cut = full({
    tasks: [
      task("q", work.id, { title: "🧭 Straße", priority: "P1", due_at: day }),
      task("a", work.id, { title: "Later", description: "-".repeat(513) }),
    ],
  });
  const stream = openFeed(frame(cut));
  const { sync } = setup([stream.respond], {}, undefined, profiler.observeSpan);
  const cases = [
    [
      { inventory_id: "I04", subtype: "viewSwitch" },
      { view: { kind: "catalog", name: "today" } },
    ],
    [
      { inventory_id: "I05", subtype: "applyFilters" },
      { view: { kind: "list" }, input: { kind: "filter", source: "p1" } },
    ],
    [
      { inventory_id: "I06", subtype: "search" },
      {
        view: { kind: "list" },
        input: { kind: "mixed", source: "strasse p1" },
      },
    ],
  ] as const;
  try {
    await snapshotAt(sync, cut.cursor);
    let generation = 0;
    for (const order of [cases, [...cases].reverse()]) {
      for (const [category, query] of order) {
        await new Promise<void>((resolve, reject) => {
          input.addEventListener(
            "click",
            () => {
              const interaction = profiler.startInteraction(category);
              const requested: TaskQuery = query;
              const expected =
                category.inventory_id === "I06"
                  ? [["q", [{ field: "title", start: 3, end: 9 }]]]
                  : [["q", undefined]];
              void sync
                .queryTasks(requested, {
                  ...interaction.request(),
                  publish(result) {
                    const rows = matching(result);
                    literal(rows, expected, category.subtype);
                    output.textContent = JSON.stringify(rows);
                    interaction.modelPublished({
                      generation: ++generation,
                      visible_rows: 1,
                      total_rows: 2,
                    });
                    const laidOut =
                      output.getBoundingClientRect().height > 0 &&
                      output.textContent === JSON.stringify(expected);
                    literal(laidOut, true, "DOM endpoint");
                    interaction.resultCommitted({
                      outcome: "completed",
                      render_stage: "layout_complete",
                      correct: laidOut,
                    });
                    interaction.end("completed");
                  },
                })
                .then(() => resolve(), reject);
            },
            { once: true },
          );
          input.click();
        });
      }
    }
    const launches = observations.filter(
      (event) => event.name === "ui.input.observed",
    );
    const endpoints = observations.filter(
      (event) => event.name === "ui.result.committed",
    );
    literal(
      endpoints.map(({ trace_id }) => trace_id),
      launches.map(({ trace_id }) => trace_id),
      "input-to-render Trace order",
    );
    return endpoints.map(({ category, render_stage, duration_ms }) => ({
      category,
      render_stage,
      duration_ms,
    }));
  } finally {
    sync.stop();
    await sync.done;
  }
}

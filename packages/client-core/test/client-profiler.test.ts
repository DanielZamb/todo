import { expect, it } from "@effect/vitest";
import {
  type DiagnosticEvent,
  DiagnosticRunId,
  interactionBudgets,
  readTraceJoins,
  summarizeInteractions,
} from "@todo/profiler";
import { createClientProfiler } from "../src/index.ts";
import { afterDecode, heldReply, reply, submit } from "./intent-fixture.ts";
import { latch } from "./latch.ts";
import {
  delta,
  frame,
  full,
  newCursor,
  oldCursor,
  openFeed,
  reset,
  setup,
  snapshotAt,
} from "./sync-fixture.ts";

const renderer = {
  run_id: DiagnosticRunId.make("88888888-8888-4888-8888-888888888888"),
  build_id: "dev",
  contract_id: "unknown",
  process_role: "electron.renderer",
  mode: "full",
  input_kind: "pointer",
  workload: "warm",
} as const;

it("records only explicit endpoints for their own Interaction", () => {
  let clock = 10;
  const events: DiagnosticEvent[] = [];
  const profiler = createClientProfiler({
    run: renderer,
    now: () => clock,
    observe: (event) => events.push(event),
  });
  const first = profiler.startInteraction({
    inventory_id: "I04",
    subtype: "viewSwitch",
  });
  const firstRequest = first.request();
  const nextRequest = first.request();
  expect(nextRequest.trace.trace_id).toBe(firstRequest.trace.trace_id);
  expect(nextRequest.trace.action_id).toBe(firstRequest.trace.action_id);
  expect(nextRequest.trace.request_id).not.toBe(firstRequest.trace.request_id);

  clock = 12;
  const second = profiler.startInteraction(
    { inventory_id: "I03", subtype: "profileSwitch" },
    { input_kind: "keyboard", mode: "compact", workload: "catch_up" },
  );
  const secondRequest = second.request();
  expect(firstRequest.trace.trace_id).not.toBe(secondRequest.trace.trace_id);
  expect(firstRequest.trace.action_id).not.toBe(secondRequest.trace.action_id);

  clock = 15;
  const publication = {
    generation: 3,
    visible_rows: 2,
    total_rows: 4,
    text: "private fixture",
  };
  second.modelPublished(publication);
  expect(events.map(({ name }) => name)).toEqual([
    "ui.input.observed",
    "ui.input.observed",
    "model.published",
  ]);

  clock = 16;
  first.end("superseded");
  first.end("cancelled");
  const endpoint = {
    render_stage: "layout_complete",
    correct: true,
    outcome: "completed",
  } as const;
  first.resultCommitted(endpoint);
  clock = 20;
  second.resultCommitted(endpoint);
  second.resultCommitted(endpoint);
  second.end("completed");

  expect(
    events.map(({ name, action_id, sequence }) => [name, action_id, sequence]),
  ).toEqual([
    ["ui.input.observed", firstRequest.trace.action_id, 1],
    ["ui.input.observed", secondRequest.trace.action_id, 2],
    ["model.published", secondRequest.trace.action_id, 3],
    ["ui.action.ended", firstRequest.trace.action_id, 4],
    ["ui.result.committed", secondRequest.trace.action_id, 5],
    ["ui.action.ended", secondRequest.trace.action_id, 6],
  ]);
  expect(events[2]).toMatchObject({
    generation: 3,
    visible_rows: 2,
    total_rows: 4,
    monotonic_ms: 15,
    input_kind: "keyboard",
    mode: "compact",
    workload: "catch_up",
    parent_span_id: events[1]?.span_id,
  });
  expect(events[3]).toMatchObject({ outcome: "superseded", duration_ms: 6 });
  expect(events[4]).toMatchObject({
    outcome: "completed",
    render_stage: "layout_complete",
    duration_ms: 8,
  });
  expect(JSON.stringify(events)).not.toContain("private fixture");
});

it("isolates synchronous and asynchronous observer failure", async () => {
  const events: DiagnosticEvent[] = [];
  const profiler = createClientProfiler({
    run: renderer,
    observe(event) {
      if (event.name === "ui.input.observed") throw Error("observer failure");
      if (event.name === "model.published")
        return Promise.reject(Error("async observer failure"));
      events.push(event);
    },
  });
  const interaction = profiler.startInteraction({
    inventory_id: "I04",
    subtype: "viewSwitch",
  });
  interaction.modelPublished({ generation: 1, visible_rows: 1, total_rows: 1 });
  interaction.resultCommitted({
    render_stage: "paint_opportunity",
    correct: true,
    outcome: "completed",
  });
  interaction.end("completed");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(events.map(({ name }) => name)).toEqual([
    "ui.result.committed",
    "ui.action.ended",
  ]);
});

it("leaves missing input and stage clocks as gaps", () => {
  const events: DiagnosticEvent[] = [];
  let clock: number | undefined;
  const profiler = createClientProfiler({
    run: renderer,
    now() {
      if (clock === undefined) throw Error("no clock");
      return clock;
    },
    observe: (event) => events.push(event),
  });
  const interaction = profiler.startInteraction({
    inventory_id: "C02",
    subtype: "list",
  });
  const finish = interaction.startSpan("server_start");
  clock = 9;
  finish("completed");
  interaction.resultCommitted({
    render_stage: "stdout_drain",
    correct: true,
    outcome: "completed",
  });
  interaction.end("completed");
  expect(events).toEqual([]);
});

it("keeps concurrent remote Patch and Reset work anonymous", async () => {
  const events: DiagnosticEvent[] = [];
  const decoded = latch<void>();
  const write = heldReply();
  const profiler = createClientProfiler({
    run: renderer,
    observe(event) {
      events.push(event);
      if (
        event.name === "span.finished" &&
        event.stage === "decode" &&
        event.category.inventory_id === "C03"
      )
        decoded.resolve();
    },
  });
  const opening = profiler.startInteraction({
    inventory_id: "I03",
    subtype: "profileSwitch",
  });
  const initial = opening.request();
  const incoming = openFeed(frame(full({ generation: "G", seq: 10 })));
  const replacement = openFeed(
    frame(full({ cursor: "replacement", generation: "H", seq: 1 })),
  );
  const { sync } = setup(
    [incoming.respond, write.serve, replacement.respond],
    { trace: initial.trace },
    undefined,
    profiler.observeSpan,
  );
  try {
    await snapshotAt(sync, oldCursor);
    const action = profiler.startInteraction({
      inventory_id: "C03",
      subtype: "edit",
    });
    const request = action.request();
    const intent = submit(sync, request);
    expect(readTraceJoins((await write.started).headers)).toEqual(
      request.trace,
    );
    write.release(reply(12));
    await afterDecode(decoded.promise);

    incoming.send(frame(delta({ through: { generation: "G", seq: 11 } })));
    await snapshotAt(sync, newCursor);
    incoming.send(
      frame(
        delta({
          predecessor: newCursor,
          cursor: "owned",
          through: { generation: "G", seq: 12 },
        }),
      ),
    );
    expect(await intent.result).toEqual({
      kind: "settled",
      operation_position: { generation: "G", seq: 12 },
      trace: request.trace,
    });
    incoming.send(reset("generation_changed"));
    await snapshotAt(sync, "replacement");

    const syncSpans = events.filter(
      (event) =>
        event.name === "span.finished" && event.stage.startsWith("sync_"),
    );
    expect(
      syncSpans.map((event) => [
        event.name === "span.finished" && event.stage,
        event.action_id,
        event.request_id,
      ]),
    ).toEqual([
      ["sync_bootstrap", initial.trace.action_id, initial.trace.request_id],
      ["sync_patch", undefined, undefined],
      ["sync_patch", request.trace.action_id, request.trace.request_id],
      ["sync_reset", undefined, undefined],
      ["sync_bootstrap", undefined, undefined],
    ]);
    expect(syncSpans[3]?.metadata).toEqual({
      reset_reason: "generation_changed",
    });
    expect(
      events.filter((event) => event.name === "ui.result.committed"),
    ).toEqual([]);
    opening.end("unavailable");
    action.end("unavailable");
  } finally {
    sync.stop();
    await sync.done;
  }
});

it("uses typed startup and stdout markers with the existing Budget rows", () => {
  const run = {
    ...renderer,
    process_role: "cli",
    mode: "terminal",
    input_kind: "command",
    workload: "cold",
  } as const;
  const category = { inventory_id: "C02", subtype: "list" } as const;
  const events: DiagnosticEvent[] = [];
  let clock = 2;
  const profiler = createClientProfiler({
    run,
    now: () => clock,
    observe: (event) => events.push(event),
  });
  const action = profiler.startInteraction(category);
  clock = 4;
  const startup = action.startSpan("server_start");
  clock = 8;
  startup("completed");
  startup("failed");
  clock = 11;
  Reflect.apply(action.resultCommitted, undefined, [
    { render_stage: "model_published", correct: true, outcome: "completed" },
  ]);
  Reflect.apply(action.resultCommitted, undefined, [
    { render_stage: "stdout_drain", correct: true, outcome: "cancelled" },
  ]);
  clock = 15;
  action.resultCommitted({
    render_stage: "stdout_drain",
    correct: true,
    outcome: "completed",
  });
  action.end("completed");
  expect(events.map(({ name }) => name)).toEqual([
    "ui.input.observed",
    "span.finished",
    "ui.result.committed",
    "ui.action.ended",
  ]);
  expect(events[1]).toMatchObject({
    stage: "server_start",
    start_ms: 4,
    duration_ms: 4,
    outcome: "completed",
    category,
    action_id: events[0]?.action_id,
  });
  const result = events[2];
  expect(result).toMatchObject({
    render_stage: "stdout_drain",
    duration_ms: 13,
  });
  if (result?.name !== "ui.result.committed" || result.outcome !== "completed")
    throw new Error("Expected one completed stdout result");
  expect(
    summarizeInteractions(
      [
        {
          ...run,
          category,
          kind: "rendered",
          render_stage: result.render_stage,
          duration_ms: result.duration_ms,
          correct: result.correct,
          outcome: result.outcome,
        },
      ],
      "category",
    ),
  ).toMatchObject([
    {
      by_20_ms: 1,
      by_300_ms: 1,
      mismatched_markers: 0,
      evidence: "sparse",
    },
  ]);
  expect(
    interactionBudgets.filter(
      ({ inventory_id, subtype }) =>
        (inventory_id === "C02" && subtype === "list") ||
        (inventory_id === "I03" && subtype === "profileSwitch"),
    ),
  ).toEqual([
    {
      inventory_id: "I03",
      subtype: "profileSwitch",
      endpoint: "rendered_result",
      median_ms: 20,
      p99_ms: 300,
    },
    {
      inventory_id: "C02",
      subtype: "list",
      endpoint: "stdout_drain",
      median_ms: 20,
      p99_ms: 300,
    },
  ]);
});

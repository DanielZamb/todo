import { expect, it } from "@effect/vitest";
import {
  type DiagnosticEvent,
  decodeDiagnosticEvent,
  decodeInteractionObservation,
  decodeSpanSample,
  diagnosticCategoryLabels,
  diagnosticSubtypeLabels,
  interactionBudgets,
  interactionCategories,
} from "../src/index.ts";

const scope = {
  schema_version: 1,
  run_id: "11111111-1111-4111-8111-111111111111",
  trace_id: "22222222-2222-4222-8222-222222222222",
  span_id: "33333333-3333-4333-8333-333333333333",
  action_id: "44444444-4444-4444-8444-444444444444",
  process_role: "electron.renderer",
  build_id: "8cafdfc73ce7b04fddbab2391eee4a692f5e02e8",
  contract_id: "unknown",
  category: { inventory_id: "I07", subtype: "task.selection.pointer" },
  mode: "compact",
  input_kind: "pointer",
  workload: "warm",
  sequence: 1,
  monotonic_ms: 8,
  clock_unit: "ms",
};

const selection = { ...scope, name: "ui.selection.committed", generation: 2 };
const engine = {
  version: "3.54.1",
  sourceId:
    "2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76",
};
const load = {
  ...scope,
  name: "span.finished",
  process_role: "server",
  stage: "engine_load",
  start_ms: 0,
  duration_ms: 8,
  outcome: "completed",
  metadata: engine,
  engine,
};
const invalid = { kind: "unknown", reason: "invalid_record" };

it("carries the Interaction inventory and label literals", () => {
  expect(interactionCategories.map(({ id }) => id)).toEqual([
    "I01",
    "I02",
    "I03",
    "I04",
    "I05",
    "I06",
    "I07",
    "I08",
    "I09",
    "I10",
    "I11",
    "I12",
    "I13",
    "I14",
    "I15",
    "I16",
    "I17",
    "I18",
    "I19",
    "I20",
    "I21",
    "I22",
    "I23",
    "I24",
    "I25",
    "I26",
    "I27",
    "I28",
    "I29",
    "I30",
    "C01",
    "C02",
    "C03",
    "C04",
    "C05",
    "C06",
    "C07",
    "C08",
  ]);
  expect(diagnosticCategoryLabels.I07).toBe("Select a Task");
  expect(diagnosticSubtypeLabels["task.selection.pointer"]).toBe(
    "Select a Task",
  );
});

it("lists the Compact field drill under direct manipulation with labels and Budgets", () => {
  expect(
    interactionCategories.find(({ id }) => id === "I08")?.subtypes,
  ).toEqual([
    "scrollFrame",
    "scrollSettled",
    "resizeFrame",
    "resizeSettled",
    "moveDivider",
    "toggleCompact",
    "toggleGroup",
    "toggleMetadata",
    "openField",
    "fieldBack",
  ]);
  expect(diagnosticSubtypeLabels.openField).toBe("Open a field");
  expect(diagnosticSubtypeLabels.fieldBack).toBe("Return to the fields");
  expect(
    interactionBudgets.filter(
      ({ subtype }) => subtype === "openField" || subtype === "fieldBack",
    ),
  ).toEqual([
    {
      inventory_id: "I08",
      subtype: "openField",
      endpoint: "rendered_result",
      median_ms: 20,
      p99_ms: 300,
    },
    {
      inventory_id: "I08",
      subtype: "fieldBack",
      endpoint: "rendered_result",
      median_ms: 20,
      p99_ms: 300,
    },
  ]);
});

it("carries selection, inspector and layout observations as distinct names", () => {
  const events = [
    selection,
    { ...selection, name: "ui.inspector.committed" },
    { ...selection, name: "ui.layout.finished", duration_ms: 0 },
    { ...selection, name: "ui.layout.committed", duration_ms: 5 },
  ];
  expect(events.map(decodeDiagnosticEvent)).toEqual(
    events.map((event) => ({ kind: "known", event })),
  );
});

it("records sync and server startup phases under their initiating Interaction", () => {
  for (const stage of [
    "sync_bootstrap",
    "sync_patch",
    "sync_reset",
    "server_start",
  ]) {
    const envelope =
      stage === "server_start"
        ? {
            ...scope,
            process_role: "cli",
            input_kind: "command",
            workload: "cold",
            category: { inventory_id: "C02", subtype: "list" },
          }
        : scope;
    const sample = { stage, duration_ms: 2, outcome: "completed" };
    const start = { ...envelope, name: "span.started", stage };
    const finish = { ...envelope, name: "span.finished", ...sample };
    expect(decodeSpanSample(sample)).toMatchObject({
      _tag: "Some",
      value: sample,
    });
    for (const event of [start, finish]) {
      expect(decodeDiagnosticEvent(event)).toEqual({ kind: "known", event });
    }
  }
});

it("retains only the four protocol Reset reasons in phase metadata", () => {
  const sample = { stage: "sync_reset", duration_ms: 0, outcome: "completed" };
  for (const reset_reason of [
    "generation_changed",
    "replay_expired",
    "cursor_invalid",
    "scope_changed",
  ]) {
    const phase = { ...sample, metadata: { reset_reason } };
    expect(decodeSpanSample(phase)).toMatchObject({
      _tag: "Some",
      value: phase,
    });
    const event = { ...scope, name: "span.finished", ...phase };
    expect(decodeDiagnosticEvent(event)).toEqual({ kind: "known", event });
  }
  const unexpected = {
    ...sample,
    metadata: { reset_reason: "an unbounded reason" },
  };
  expect(decodeSpanSample(unexpected)._tag).toBe("None");
  expect(
    decodeDiagnosticEvent({ ...scope, name: "span.finished", ...unexpected }),
  ).toEqual(invalid);
});

it("records a background Patch without crediting an Interaction Budget", () => {
  const { action_id: _action, ...background } = scope;
  const event = {
    ...background,
    category: { inventory_id: "unknown", subtype: "unknown" },
    input_kind: "background",
    name: "span.finished",
    stage: "sync_patch",
    duration_ms: 1,
    outcome: "completed",
  };
  expect(decodeDiagnosticEvent(event)).toEqual({ kind: "known", event });
  expect(decodeInteractionObservation(event)._tag).toBe("None");
  expect(
    decodeDiagnosticEvent({
      ...event,
      category: { inventory_id: "I31", subtype: "sync" },
    }),
  ).toEqual(invalid);
});

it("decodes a full build and dev but refuses the seven-digit build mutant value", () => {
  expect(decodeDiagnosticEvent(selection)).toMatchObject({
    kind: "known",
    event: { build_id: "8cafdfc73ce7b04fddbab2391eee4a692f5e02e8" },
  });
  expect(
    decodeDiagnosticEvent({ ...selection, build_id: "dev" }),
  ).toMatchObject({
    kind: "known",
    event: { build_id: "dev" },
  });
  expect(decodeDiagnosticEvent({ ...selection, build_id: "f76bcd8" })).toEqual(
    invalid,
  );
});

it("refuses a known subtype paired with the wrong Interaction category", () => {
  expect(
    decodeDiagnosticEvent({
      ...selection,
      category: { inventory_id: "I07", subtype: "save" },
    }),
  ).toEqual(invalid);
});

it("reports unknown versions and names without returning supplied data", () => {
  expect(decodeDiagnosticEvent({ ...selection, schema_version: 2 })).toEqual({
    kind: "unknown",
    reason: "unknown_version",
  });
  expect(
    decodeDiagnosticEvent({ ...selection, name: "private event" }),
  ).toEqual({
    kind: "unknown",
    reason: "unknown_event",
  });
});

it("rejects excess content on a valid event and within valid metadata", () => {
  const ordinary = {
    ...scope,
    name: "span.finished",
    stage: "database",
    duration_ms: 2,
    outcome: "completed",
    metadata: { statement: "store.read" },
  };
  expect(decodeDiagnosticEvent(ordinary)).toEqual({
    kind: "known",
    event: ordinary,
  });
  expect(
    decodeDiagnosticEvent({ ...ordinary, task_id: scope.action_id }),
  ).toEqual(invalid);
  expect(
    decodeDiagnosticEvent({
      ...ordinary,
      metadata: {
        ...ordinary.metadata,
        path: "/private/fixture",
        sql: "SELECT *",
      },
    }),
  ).toEqual(invalid);
});

it("rejects dynamic text in allowlisted scalar fields", () => {
  expect(
    decodeDiagnosticEvent({
      ...selection,
      metadata: { statement: "SELECT *" },
    }),
  ).toEqual(invalid);
  expect(
    decodeDiagnosticEvent({
      ...selection,
      metadata: { error: "a private error message" },
    }),
  ).toEqual(invalid);
  expect(
    decodeDiagnosticEvent({
      ...selection,
      request_id: "a private request header",
    }),
  ).toEqual(invalid);
});

it("uses verified Engine metadata in both the run identity and the Engine phase", () => {
  const result = decodeDiagnosticEvent(load);
  expect(result).toEqual({ kind: "known", event: load });
  expect(
    decodeDiagnosticEvent({
      ...load,
      metadata: { ...engine, sourceId: engine.sourceId.slice(0, -1) },
    }),
  ).toEqual(invalid);
  expect(
    decodeDiagnosticEvent({
      ...load,
      engine: { ...engine, version: "3.54.1 with private path" },
    }),
  ).toEqual(invalid);
});

function engineSourceId(event: DiagnosticEvent) {
  if (event.name === "span.finished" && event.stage === "engine_load") {
    return event.metadata.sourceId;
  }
  return undefined;
}

it("narrows an Engine Span to its identity metadata", () => {
  const result = decodeDiagnosticEvent(load);
  expect(result.kind === "known" && engineSourceId(result.event)).toBe(
    "2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76",
  );
  expect(
    decodeDiagnosticEvent({ ...load, metadata: { busy_count: 0 } }),
  ).toEqual(invalid);
});

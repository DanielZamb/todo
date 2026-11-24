import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  analyzeRecording,
  type ComparableRunDescriptor,
  capRecordingSummary,
  type DiagnosticEvent,
  emptyRecordingAdmission,
  interactionCategories,
  makeDiagnosticEvent,
  RecordingRefusal,
  RecordingSummaryRow,
  recordingClockDiscontinuities,
  recordingComparisonRefusal,
  recordingObservations,
  recordingSequenceGaps,
  recordingsComparable,
  summarizeRecording,
  uniqueRecordingEvents,
} from "../src/index.ts";

const runA = "11111111-1111-4111-8111-111111111111";
const runB = "22222222-2222-4222-8222-222222222222";
const traceA = "33333333-3333-4333-8333-333333333333";
const buildA = "a".repeat(64);
const buildB = "b".repeat(64);
const contractA = "c".repeat(64);
const strict = { onExcessProperty: "error" } as const;

const hexId = (n: number, prefix = "4") =>
  `${prefix}${"0".repeat(7)}-${"0".repeat(4)}-4000-8000-${String(n).padStart(12, "0")}`;

function eventOf(
  fields: Record<string, unknown> & {
    readonly name: DiagnosticEvent["name"];
    readonly sequence: number;
  },
): DiagnosticEvent {
  return makeDiagnosticEvent({
    schema_version: 1,
    run_id: runA,
    process_role: "electron.renderer",
    build_id: buildA,
    contract_id: contractA,
    category: { inventory_id: "I07", subtype: "task.selection.pointer" },
    mode: "full",
    input_kind: "pointer",
    workload: "warm",
    monotonic_ms: fields.sequence * 10,
    clock_unit: "ms",
    trace_id: traceA,
    span_id: hexId(fields.sequence, "5"),
    ...fields,
  } as DiagnosticEvent);
}

it("counts legacy terminal markers regardless of category (cli.diagnostics.legacy-terminal-markers)", () => {
  const cliAction = hexId(1);
  const uiAction = hexId(2);
  const analysis = analyzeRecording([
    eventOf({
      name: "ui.input.observed",
      process_role: "cli",
      category: { inventory_id: "C02", subtype: "list" },
      mode: "terminal",
      input_kind: "command",
      action_id: cliAction,
      sequence: 1,
      monotonic_ms: 10,
    }),
    eventOf({
      name: "ui.result.committed",
      process_role: "cli",
      category: { inventory_id: "C02", subtype: "list" },
      mode: "terminal",
      input_kind: "command",
      action_id: cliAction,
      sequence: 2,
      monotonic_ms: 25,
      duration_ms: 15,
      outcome: "completed",
      render_stage: "layout_complete",
      correct: true,
    }),
    eventOf({
      name: "ui.input.observed",
      process_role: "cli",
      category: { inventory_id: "I07", subtype: "task.selection.pointer" },
      mode: "terminal",
      input_kind: "command",
      action_id: uiAction,
      sequence: 3,
      monotonic_ms: 30,
    }),
    eventOf({
      name: "ui.result.committed",
      process_role: "cli",
      category: { inventory_id: "I07", subtype: "task.selection.pointer" },
      mode: "terminal",
      input_kind: "command",
      action_id: uiAction,
      sequence: 4,
      monotonic_ms: 52,
      duration_ms: 22,
      outcome: "completed",
      render_stage: "stdout_drain",
      correct: true,
    }),
  ]);
  expect(analysis.clock_discontinuities).toBe(0);
  expect(analysis.sequence_gaps).toBe(0);
  expect(analysis.summary).toHaveLength(2);
  for (const row of analysis.summary) {
    Schema.decodeUnknownSync(RecordingSummaryRow, strict)(row);
    expect(row.completed_samples).toBe(1);
    expect(row.evidence).toBe("sparse");
  }
  const cliRow = analysis.summary.find(
    (r) => r.category.inventory_id === "C02",
  );
  const uiRow = analysis.summary.find((r) => r.category.inventory_id === "I07");
  expect(cliRow).toMatchObject({
    p50_ms: 15,
    by_20_ms: 1,
    by_300_ms: 1,
    fraction_by_20_ms: 1,
    fraction_by_300_ms: 1,
  });
  expect(uiRow).toMatchObject({
    p50_ms: 22,
    by_20_ms: 0,
    by_300_ms: 1,
    fraction_by_20_ms: 0,
    fraction_by_300_ms: 1,
  });
});

it("deduplicates identical events and refuses sequence or action phase conflicts", () => {
  const action = hexId(10);
  const ev = eventOf({
    name: "ui.input.observed",
    action_id: action,
    sequence: 1,
  });
  expect(uniqueRecordingEvents([ev, { ...ev }])).toEqual([ev]);

  expect(() =>
    uniqueRecordingEvents([
      ev,
      eventOf({
        name: "ui.input.observed",
        action_id: action,
        sequence: 1,
        monotonic_ms: 99,
      }),
    ]),
  ).toThrowError(new RecordingRefusal("sequence_conflict"));

  expect(() =>
    uniqueRecordingEvents([
      ev,
      eventOf({
        name: "ui.input.observed",
        action_id: action,
        sequence: 2,
      }),
    ]),
  ).toThrowError(new RecordingRefusal("action_conflict"));
});

it("detects clock discontinuities per role and marks rendered accuracy false and summary incomplete", () => {
  const action = hexId(20);
  const unfinished = hexId(21);
  const events = [
    eventOf({
      name: "ui.input.observed",
      action_id: action,
      sequence: 1,
      monotonic_ms: 50,
    }),
    eventOf({
      name: "ui.result.committed",
      action_id: action,
      sequence: 2,
      monotonic_ms: 40,
      duration_ms: 10,
      outcome: "completed",
      render_stage: "presented_frame",
      correct: true,
    }),
    eventOf({
      name: "ui.input.observed",
      action_id: unfinished,
      sequence: 3,
      monotonic_ms: 45,
    }),
  ];
  expect(recordingClockDiscontinuities(events)).toBe(1);
  const observations = recordingObservations(events);
  expect(observations[0]).toMatchObject({ kind: "rendered", correct: false });
  expect(observations[1]).toMatchObject({ kind: "unfinished", age_ms: null });
  const analysis = analyzeRecording(events);
  expect(analysis.clock_discontinuities).toBe(1);
  expect(analysis.summary[0]).toMatchObject({
    evidence: "incomplete",
    fraction_by_20_ms: null,
    fraction_by_300_ms: null,
    oldest_incomplete_ms: null,
  });
});

it("counts leading and interior sequence gaps per role and forces incomplete evidence", () => {
  const a1 = hexId(30);
  const a2 = hexId(31);
  const events = [
    eventOf({
      name: "ui.input.observed",
      action_id: a1,
      sequence: 3,
      monotonic_ms: 10,
    }),
    eventOf({
      name: "ui.result.committed",
      action_id: a1,
      sequence: 6,
      monotonic_ms: 20,
      duration_ms: 10,
      outcome: "completed",
      render_stage: "presented_frame",
      correct: true,
    }),
    eventOf({
      name: "ui.input.observed",
      process_role: "electron.main",
      action_id: a2,
      sequence: 1,
      monotonic_ms: 15,
    }),
  ];
  expect(recordingSequenceGaps(events)).toBe(4);
  const analysis = analyzeRecording(events);
  expect(analysis.sequence_gaps).toBe(4);
  expect(analysis.summary[0]).toMatchObject({
    evidence: "incomplete",
    fraction_by_20_ms: null,
    fraction_by_300_ms: null,
  });
});

it("tracks recovery uncertainty against clean process termination", () => {
  const action = hexId(40);
  const base = [
    eventOf({
      name: "ui.input.observed",
      action_id: action,
      sequence: 1,
      monotonic_ms: 10,
    }),
    eventOf({
      name: "ui.result.committed",
      action_id: action,
      sequence: 2,
      monotonic_ms: 20,
      duration_ms: 10,
      outcome: "completed",
      render_stage: "presented_frame",
      correct: true,
    }),
  ];
  expect(analyzeRecording(base, false).recovery_uncertain).toBe(false);
  const uncertain = analyzeRecording(base, true);
  expect(uncertain.recovery_uncertain).toBe(true);
  expect(uncertain.summary[0]).toMatchObject({
    evidence: "incomplete",
    fraction_by_20_ms: null,
    fraction_by_300_ms: null,
  });

  const clean = analyzeRecording(
    [
      ...base,
      eventOf({
        name: "process.terminated",
        sequence: 3,
        monotonic_ms: 30,
        reason: "clean",
      }),
    ],
    true,
  );
  expect(clean.recovery_uncertain).toBe(false);
  expect(clean.summary[0]?.evidence).toBe("sparse");
});

it("attributes known recording.loss starts, counts unattributed starts, handles crashes, and honors admission marks", () => {
  const crashedAction = hexId(50);
  const orphanCommit = hexId(51);
  const events: DiagnosticEvent[] = [
    eventOf({
      name: "recording.loss",
      sequence: 1,
      category: { inventory_id: "I07", subtype: "task.selection.pointer" },
      lost_starts: 2,
      dropped_events: 2,
    }),
    eventOf({
      name: "recording.loss",
      sequence: 2,
      category: { inventory_id: "unknown", subtype: "unknown" },
      lost_starts: 3,
      dropped_events: 3,
    }),
    eventOf({
      name: "ui.action.started",
      action_id: crashedAction,
      sequence: 3,
      monotonic_ms: 30,
    }),
    eventOf({
      name: "process.terminated",
      sequence: 4,
      monotonic_ms: 60,
      reason: "crashed",
    }),
    eventOf({
      name: "ui.result.committed",
      action_id: orphanCommit,
      sequence: 5,
      monotonic_ms: 60,
      duration_ms: 5,
      outcome: "completed",
      render_stage: "presented_frame",
      correct: true,
    }),
  ];
  const analysis = analyzeRecording(events);
  expect(analysis.unattributed_lost_starts).toBe(3);
  expect(analysis.summary[0]).toMatchObject({
    starts: 4,
    completed_samples: 1,
    by_outcome: { lost: 2, crashed: 1, completed: 1 },
    oldest_incomplete_ms: 30,
    evidence: "incomplete",
    fraction_by_20_ms: null,
    fraction_by_300_ms: null,
  });

  const cleanEvents = [
    eventOf({ name: "ui.input.observed", action_id: hexId(52), sequence: 1 }),
    eventOf({
      name: "ui.result.committed",
      action_id: hexId(52),
      sequence: 2,
      duration_ms: 5,
      outcome: "completed",
      render_stage: "presented_frame",
      correct: true,
    }),
  ];
  expect(summarizeRecording(cleanEvents)[0]?.evidence).toBe("sparse");
  const admittedIncomplete = analyzeRecording(
    cleanEvents,
    false,
    new Map([[runA, { ...emptyRecordingAdmission(), refused_batches: 1 }]]),
  );
  expect(admittedIncomplete.summary[0]).toMatchObject({
    evidence: "incomplete",
    fraction_by_20_ms: null,
    fraction_by_300_ms: null,
  });
});

it("caps summary rows at 256 and counts omitted groups", () => {
  const pairs = interactionCategories.flatMap(({ id, subtypes }) =>
    subtypes.map((subtype) => ({ inventory_id: id, subtype })),
  );
  const events: DiagnosticEvent[] = [];
  let seq = 1;
  for (const mode of ["full", "compact"] as const) {
    for (const category of pairs) {
      if (seq > 260) break;
      const id = hexId(100 + seq);
      events.push(
        eventOf({
          name: "ui.input.observed",
          category,
          mode,
          action_id: id,
          sequence: seq++,
        }),
      );
    }
  }
  const analysis = analyzeRecording(events);
  expect(analysis.summary.length).toBeGreaterThan(256);
  const capped = capRecordingSummary(analysis.summary);
  expect(capped.summary).toHaveLength(256);
  expect(capped.omitted_groups).toBe(analysis.summary.length - 256);
});

it("enforces all 14 comparison preconditions and accepts matching A/B runs across builds", () => {
  const baseComparison = {
    fixture_hash: "1".repeat(64),
    script_hash: "2".repeat(64),
    environment_hash: "3".repeat(64),
    configuration: "release" as const,
    render_stage: "presented_frame" as const,
    concurrency: 2,
  };
  const makeRun = (
    overrides: Partial<ComparableRunDescriptor> = {},
  ): ComparableRunDescriptor => ({
    app: "electron",
    build_id: buildA,
    contract_id: contractA,
    comparison: baseComparison,
    admission: emptyRecordingAdmission(),
    ...overrides,
  });

  const comparableAfter = makeRun({ build_id: buildB });
  expect(
    recordingComparisonRefusal(makeRun(), comparableAfter),
  ).toBeUndefined();
  expect(recordingsComparable(makeRun(), comparableAfter)).toBe(true);

  const cases: readonly [
    ComparableRunDescriptor,
    ComparableRunDescriptor,
    string,
  ][] = [
    [
      makeRun({
        admission: { ...emptyRecordingAdmission(), incomplete: true },
      }),
      comparableAfter,
      "incomplete_run",
    ],
    [makeRun({ comparison: undefined }), comparableAfter, "missing_comparison"],
    [makeRun({ build_id: "dev" }), comparableAfter, "unknown_build"],
    [makeRun({ contract_id: "unknown" }), comparableAfter, "unknown_contract"],
    [
      makeRun({
        comparison: { ...baseComparison, configuration: "unknown" },
      }),
      comparableAfter,
      "unknown_configuration",
    ],
    [
      makeRun({
        comparison: { ...baseComparison, render_stage: "unavailable" },
      }),
      comparableAfter,
      "unknown_render_stage",
    ],
    [makeRun(), makeRun({ app: "macos" }), "app_mismatch"],
    [makeRun(), makeRun({ contract_id: "9".repeat(64) }), "contract_mismatch"],
    [
      makeRun(),
      makeRun({
        comparison: { ...baseComparison, fixture_hash: "9".repeat(64) },
      }),
      "fixture_mismatch",
    ],
    [
      makeRun(),
      makeRun({
        comparison: { ...baseComparison, script_hash: "9".repeat(64) },
      }),
      "script_mismatch",
    ],
    [
      makeRun(),
      makeRun({
        comparison: { ...baseComparison, environment_hash: "9".repeat(64) },
      }),
      "environment_mismatch",
    ],
    [
      makeRun(),
      makeRun({ comparison: { ...baseComparison, configuration: "debug" } }),
      "configuration_mismatch",
    ],
    [
      makeRun(),
      makeRun({
        comparison: { ...baseComparison, render_stage: "layout_complete" },
      }),
      "render_stage_mismatch",
    ],
    [
      makeRun(),
      makeRun({ comparison: { ...baseComparison, concurrency: 4 } }),
      "concurrency_mismatch",
    ],
  ];

  for (const [before, after, reason] of cases) {
    expect(recordingComparisonRefusal(before, after)).toBe(reason);
    expect(recordingsComparable(before, after)).toBe(false);
  }
  expect(
    analyzeRecording([
      eventOf({
        name: "ui.input.observed",
        run_id: runA,
        action_id: hexId(1),
        sequence: 1,
      }),
      eventOf({
        name: "ui.input.observed",
        run_id: runB,
        action_id: hexId(2),
        sequence: 1,
      }),
    ]).summary,
  ).toHaveLength(2);
});

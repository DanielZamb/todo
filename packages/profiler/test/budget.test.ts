import { expect, it } from "@effect/vitest";
import {
  decodeInteractionObservation,
  interactionBudgets,
  summarizeInteractions,
} from "../src/index.ts";

const scope = {
  run_id: "11111111-1111-4111-8111-111111111111",
  process_role: "electron.renderer",
  build_id: "dev",
  contract_id: "unknown",
  category: { inventory_id: "I07", subtype: "task.selection.pointer" },
  mode: "compact",
  input_kind: "pointer",
  workload: "warm",
};
const render = {
  kind: "rendered",
  outcome: "completed",
  correct: true,
  render_stage: "layout_complete",
};
function observation(payload: object) {
  const decoded = decodeInteractionObservation({ ...scope, ...payload });
  if (decoded._tag === "None") throw new Error("Invalid fixture");
  return decoded.value;
}

it("sets literal Budgets at rendered result and CLI stdout drain", () => {
  expect(
    interactionBudgets.filter(
      ({ subtype }) =>
        subtype === "task.selection.pointer" || subtype === "list",
    ),
  ).toEqual([
    {
      inventory_id: "I07",
      subtype: "task.selection.pointer",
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

it("uses nearest rank and keeps unfinished starts in both deadline denominators", () => {
  const rendered = [900, 10, 300, 20].map((duration_ms) =>
    observation({ ...render, duration_ms }),
  );
  const pending = observation({
    kind: "unfinished",
    outcome: "pending",
    age_ms: 400,
    count: 3,
  });
  const [budget] = summarizeInteractions([...rendered, pending], "category");
  expect(budget).toMatchObject({
    starts: 7,
    completed_samples: 4,
    p50_ms: 20,
    p90_ms: 900,
    p99_ms: 900,
    max_ms: 900,
    by_20_ms: 2,
    by_300_ms: 3,
    fraction_by_20_ms: 0.2857142857142857,
    fraction_by_300_ms: 0.42857142857142855,
    oldest_incomplete_ms: 400,
    evidence: "incomplete",
  });
});

it("keeps missing observations out of quantiles and rejects manufactured duration", () => {
  const lost = { kind: "unfinished", outcome: "lost", age_ms: null, count: 1 };
  expect(
    summarizeInteractions([observation(lost)], "category")[0],
  ).toMatchObject({
    starts: 1,
    completed_samples: 0,
    p50_ms: null,
    p90_ms: null,
    p99_ms: null,
    oldest_incomplete_ms: null,
    evidence: "incomplete",
  });
  expect(
    decodeInteractionObservation({ ...scope, ...lost, duration_ms: 0 })._tag,
  ).toBe("None");
});

it("keeps model publication and fast failures out of correctly rendered counts", () => {
  const [budget] = summarizeInteractions(
    [
      observation({
        ...render,
        duration_ms: 1,
        render_stage: "model_published",
      }),
      observation({ ...render, duration_ms: 2, outcome: "failed" }),
      observation({ ...render, duration_ms: 3, correct: false }),
      observation({ ...render, duration_ms: 4, outcome: "refused" }),
    ],
    "any",
  );
  expect(budget).toMatchObject({
    p50_ms: 2,
    by_20_ms: 1,
    by_300_ms: 1,
    evidence: "unproven",
  });
});

const cli = {
  process_role: "cli",
  category: { inventory_id: "C02", subtype: "list" },
};

it("counts CLI layout in the legacy policy and reports it as a Budget marker mismatch", () => {
  const layoutOnly = observation({ ...render, ...cli, duration_ms: 1 });
  const legacy = {
    ...scope,
    ...cli,
    starts: 1,
    completed_samples: 1,
    by_outcome: {
      completed: 1,
      pending: 0,
      superseded: 0,
      refused: 0,
      conflicted: 0,
      failed: 0,
      cancelled: 0,
      unavailable: 0,
      crashed: 0,
      timed_out: 0,
      lost: 0,
    },
    p50_ms: 1,
    p90_ms: 1,
    p99_ms: 1,
    max_ms: 1,
    by_20_ms: 1,
    by_300_ms: 1,
    fraction_by_20_ms: 1,
    fraction_by_300_ms: 1,
    oldest_incomplete_ms: null,
    evidence: "sparse",
  };
  expect(summarizeInteractions([layoutOnly], "any")).toEqual([legacy]);
  expect(summarizeInteractions([layoutOnly], "category")).toEqual([
    {
      ...legacy,
      completed_samples: 0,
      p50_ms: null,
      p90_ms: null,
      p99_ms: null,
      max_ms: null,
      by_20_ms: 0,
      by_300_ms: 0,
      fraction_by_20_ms: 0,
      fraction_by_300_ms: 0,
      mismatched_markers: 1,
      evidence: "unproven",
    },
  ]);
});

it("uses stdout drain for CLI evidence and marks sparse samples", () => {
  const [drained] = summarizeInteractions(
    [
      observation({
        ...render,
        ...cli,
        duration_ms: 1,
        render_stage: "stdout_drain",
      }),
    ],
    "category",
  );
  expect(drained).toMatchObject({
    by_20_ms: 1,
    mismatched_markers: 0,
    evidence: "sparse",
  });
  const [renderer] = summarizeInteractions(
    [observation({ ...render, duration_ms: 1, render_stage: "stdout_drain" })],
    "category",
  );
  expect(renderer).toMatchObject({
    starts: 1,
    completed_samples: 0,
    by_20_ms: 0,
    mismatched_markers: 1,
  });
});

import { expect, it } from "@effect/vitest";
import { BatchEdgeReport } from "@todo/contract";
import { Schema } from "effect";

const at = "2026-11-21T19:58:40.121Z";
const changed = {
  generated_at: at,
  dependent_id: "A",
  blocker_id: "B",
  from_version: 2,
  to_version: 3,
  outcome: "added",
  seq: 16,
  warnings: [],
};
const unchanged = {
  ...changed,
  outcome: "unchanged",
  from_version: 3,
  seq: null,
};
const refusal = {
  index: 1,
  exit_code: 4,
  error: {
    exit_code: 4,
    exit_meaning: "Conflict",
    generated_at: at,
    code: "occ_conflict",
    message:
      "Task changed. Reload and retry with its current --expected-version.",
    details: { current_version: 3 },
  },
};
const position = { generation: "initial", seq: 16 };
const decode = Schema.decodeUnknownSync(BatchEdgeReport, {
  onExcessProperty: "error",
});

it("decodes mixed Dependency replies and omits an apply position when it cannot settle", () => {
  const results = [{ index: 0, result: changed }, refusal];
  const applied = {
    generated_at: at,
    dry_run: false,
    results,
    operation_position: position,
  };
  expect(decode(applied)).toEqual(applied);
  const unsettled = { generated_at: at, dry_run: false, results };
  expect(decode(unsettled)).toEqual(unsettled);
  const preview = {
    generated_at: at,
    dry_run: true,
    results: [{ index: 0, result: { ...changed, dry_run: true } }, refusal],
  };
  expect(decode(preview)).toEqual(preview);
});

it("refuses impossible preview markers, positions and unchanged results", () => {
  const applied = { generated_at: at, dry_run: false };
  const preview = { generated_at: at, dry_run: true };
  const results = [{ index: 0, result: changed }, refusal];
  for (const value of [
    { ...applied, results, operation_position: { ...position, seq: 15 } },
    { ...applied, results: [refusal], operation_position: position },
    {
      ...applied,
      results: [{ index: 0, result: unchanged }],
      operation_position: position,
    },
    {
      ...applied,
      results: [{ index: 0, result: { ...changed, dry_run: true } }],
    },
    {
      ...applied,
      results: [
        { index: 0, result: { ...changed, operation_position: position } },
      ],
    },
    { ...preview, results },
    {
      ...preview,
      results: [{ index: 0, result: { ...changed, dry_run: true } }],
      operation_position: position,
    },
  ])
    expect(() => decode(value)).toThrow();
});

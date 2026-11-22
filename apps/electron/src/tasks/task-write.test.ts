import { expect, it } from "@effect/vitest";
import type { IntentOutcome } from "@todo/client-core";
import { receiptOutcome } from "./task-write.ts";

// How a write counts in the profiler: only a write the server did not answer, refused or failed counts as failed. An edge that
// was already there changed nothing and still completed.
const outcomes: readonly [IntentOutcome, "completed" | "failed"][] = [
  [
    { kind: "settled", operation_position: { generation: "G", seq: 1 } },
    "completed",
  ],
  [{ kind: "unchanged" }, "completed"],
  [{ kind: "stale_scope" }, "failed"],
  [
    {
      kind: "unknown",
      code: "write_outcome_unknown",
      reason: "x",
      recovery: { kind: "history" },
    },
    "failed",
  ],
];

it.each(outcomes)("counts %j as %s", (outcome, expected) => {
  expect(receiptOutcome(outcome)).toBe(expected);
});

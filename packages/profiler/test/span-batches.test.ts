import { afterEach, beforeEach, expect, it } from "@effect/vitest";
import { vi } from "vitest";
import type { RecordingBatch } from "../src/recorder/metadata.ts";
import type { CommandResult } from "../src/recorder/protocol.ts";
import { spanBatches, spanBatchMs } from "../src/recorder/span-batches.ts";

const limits = { batchEvents: 4, batchBytes: 1000 };
const failed: CommandResult = { kind: "queue_full" };
const one = (sequence: number) =>
  ({
    schema_version: 1,
    batch_id: `batch-${sequence}`,
    run: {},
    events: [{ sequence }],
  }) as unknown as RecordingBatch;

let submitted: { id: string; sequences: number[] }[];
const batches = () =>
  spanBatches(limits, async ({ batch_id, events }) => {
    submitted.push({
      id: batch_id,
      sequences: events.map(({ sequence }) => sequence),
    });
    return failed;
  });

beforeEach(() => {
  submitted = [];
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("submits the Spans that arrive together as one batch, in order", async () => {
  const spans = batches();
  const results = [1, 2, 3].map((n) => spans.add(one(n), 10));
  expect(submitted).toEqual([]);
  vi.advanceTimersByTime(spanBatchMs - 1);
  expect(submitted).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(submitted).toEqual([{ id: "batch-1", sequences: [1, 2, 3] }]);
  // Each caller learns what became of the batch its Span went into.
  expect(await Promise.all(results)).toEqual([failed, failed, failed]);
  vi.advanceTimersByTime(spanBatchMs * 5);
  expect(submitted).toHaveLength(1);
});

it("never holds a batch over the limits of one", () => {
  const spans = batches();
  for (let n = 1; n <= 5; n++) void spans.add(one(n), 10);
  expect(submitted).toEqual([{ id: "batch-1", sequences: [1, 2, 3, 4] }]);
  void spans.add(one(6), 990);
  expect(submitted).toHaveLength(1);
  void spans.add(one(7), 1);
  expect(submitted.at(-1)).toEqual({ id: "batch-5", sequences: [5, 6] });
});

it("submits what is waiting at once when it is asked to", () => {
  const spans = batches();
  spans.flush();
  expect(submitted).toEqual([]);
  void spans.add(one(1), 10);
  spans.flush();
  expect(submitted).toEqual([{ id: "batch-1", sequences: [1] }]);
  vi.advanceTimersByTime(spanBatchMs * 2);
  expect(submitted).toHaveLength(1);
});

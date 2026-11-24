import { expect, it } from "@effect/vitest";
import { BatchEditReport, ImportReport } from "@todo/contract";
import { Schema } from "effect";
import { createIntents } from "../src/intents.ts";

const decodeBatchReport = Schema.decodeUnknownSync(BatchEditReport);
const decodeImportReport = Schema.decodeUnknownSync(ImportReport);

const generatedAt = "2030-01-01T00:00:00.000Z";
const taskOne = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111";
const position = { generation: "G", seq: 15 };
const trace = { trace_id: "bulk-trace" } as never;

const batchDryRunReply = decodeBatchReport({
  generated_at: generatedAt,
  dry_run: true,
  items: [
    {
      task_id: taskOne,
      from_version: 2,
      current_version: 2,
      outcome: "updated",
    },
  ],
  totals: { updated: 1, rejected: 0 },
});

const batchAppliedReply = decodeBatchReport({
  operation_position: position,
  generated_at: generatedAt,
  dry_run: false,
  items: [
    {
      task_id: taskOne,
      from_version: 2,
      current_version: 3,
      outcome: "updated",
    },
  ],
  totals: { updated: 1, rejected: 0 },
});

const importDryRunReply = decodeImportReport({
  generated_at: generatedAt,
  dry_run: true,
  items: [
    {
      external_id: "ext-1",
      task_id: null,
      from_version: null,
      changed_fields: ["title"],
      outcome: "created",
    },
  ],
  totals: { created: 1, updated: 0, unchanged: 0, rejected: 0 },
});

const importAppliedReply = decodeImportReport({
  operation_position: position,
  generated_at: generatedAt,
  dry_run: false,
  items: [
    {
      external_id: "ext-1",
      task_id: taskOne,
      from_version: null,
      changed_fields: ["title"],
      outcome: "created",
    },
  ],
  totals: { created: 1, updated: 0, unchanged: 0, rejected: 0 },
});

const setup = (
  reply: object | (() => Promise<object>),
  initialThrough = { generation: "G", seq: 10 },
) => {
  let through = initialThrough;
  const intents = createIntents({
    getThrough: () => through as never,
    publish: () => {},
  });
  const scope = {
    commit: (run: () => void) => {
      run();
      return true;
    },
    request: async () => (typeof reply === "function" ? reply() : reply),
  };
  return {
    intents,
    setThrough: (next: typeof through) => {
      through = next;
    },
    submit: () =>
      intents.bind(scope as never).submitIntent((() => undefined) as never, {
        trace,
      }),
  };
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

it("settles a dry-run batch edit at once as unchanged while keeping its report", async () => {
  const { intents, submit } = setup(batchDryRunReply);
  const outcome = await submit().result;
  expect(outcome).toEqual({
    kind: "unchanged",
    bulkReport: batchDryRunReply,
    trace,
  });
  expect(intents.getPending()).toEqual([]);
});

it("settles a dry-run or zero-mutation import at once while keeping its report", async () => {
  const { intents, submit } = setup(importDryRunReply);
  const outcome = await submit().result;
  expect(outcome).toEqual({
    kind: "unchanged",
    bulkReport: importDryRunReply,
    trace,
  });
  expect(intents.getPending()).toEqual([]);
});

it("waits for the operation position on mutating bulk writes and settles with the report", async () => {
  const { intents, setThrough, submit } = setup(batchAppliedReply);
  const submission = submit();
  await tick();
  expect(intents.getPending()).toHaveLength(1);
  setThrough(position);
  intents.advance(position as never, false);
  expect(await submission.result).toEqual({
    kind: "settled",
    operation_position: position,
    bulkReport: batchAppliedReply,
    trace,
  });
  expect(intents.getPending()).toEqual([]);
});

it("carries bulkReport across scope transfer(true) until the new generation settles", async () => {
  const { intents, submit } = setup(importAppliedReply);
  const submission = submit();
  await tick();
  const carried = await intents.transfer(true);
  expect(carried).toHaveLength(1);

  let nextThrough = { generation: "G", seq: 14 };
  const nextIntents = createIntents({
    getThrough: () => nextThrough as never,
    publish: () => {},
    confirmed: carried,
  });
  nextThrough = position;
  nextIntents.advance(position as never, false);

  expect(await submission.result).toEqual({
    kind: "settled",
    operation_position: position,
    bulkReport: importAppliedReply,
    trace,
  });
});

it("does not mistake a malformed bulk-like object without a full report for unchanged", async () => {
  const { submit } = setup({
    dry_run: true,
    items: [],
    totals: { updated: 0 },
  });
  const outcome = await submit().result;
  expect(outcome.kind).toBe("unknown");
});

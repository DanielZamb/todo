import { expect, it } from "@effect/vitest";
import { AttachManyReport } from "@todo/contract";
import { Schema } from "effect";
import { createIntents } from "../src/intents.ts";

const decodeReport = Schema.decodeUnknownSync(AttachManyReport);
const taskA = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111";
const taskB = "5c1f3a7e-0b1c-4d2e-9a3b-222222222222";
const position = { generation: "G", seq: 15 };
const trace = { trace_id: "attach-many-trace" } as never;

const dryRunReport = decodeReport({
  generated_at: "2030-01-01T00:00:00.000Z",
  dry_run: true,
  items: [
    {
      task_id: taskA,
      from_version: 2,
      current_version: 2,
      outcome: "attached",
      attached: 1,
    },
  ],
  totals: { attached: 1, unchanged: 0, rejected: 0 },
});

const committedReport = decodeReport({
  operation_position: position,
  generated_at: "2030-01-01T00:00:00.000Z",
  dry_run: false,
  items: [
    {
      task_id: taskA,
      from_version: 2,
      current_version: 3,
      outcome: "attached",
      attached: 1,
    },
    {
      task_id: taskB,
      from_version: 4,
      current_version: 4,
      outcome: "unchanged",
      attached: 0,
    },
  ],
  totals: { attached: 1, unchanged: 1, rejected: 0 },
});

function submit(reply: unknown, through = { generation: "G", seq: 10 }) {
  const intents = createIntents({
    getThrough: () => through as never,
    publish: () => {},
  });
  const scope = {
    commit: (run: () => void) => {
      run();
      return true;
    },
    request: async () => reply,
  };
  const submission = intents
    .bind(scope as never)
    .submitIntent((() => undefined) as never, { trace });
  return { intents, submission };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

it("settles dry_run or zero-mutation AttachManyReport without operation_position as unchanged", async () => {
  const { intents, submission } = submit(dryRunReport);
  expect(await submission.result).toEqual({
    kind: "unchanged",
    attachMany: dryRunReport,
    trace,
  });
  expect(intents.getPending()).toEqual([]);
});

it("holds committed AttachManyReport until snapshot covers operation_position, then settles with report", async () => {
  const { intents, submission } = submit(committedReport, {
    generation: "G",
    seq: 12,
  });
  await tick();
  expect(intents.getPending()).toHaveLength(1);

  intents.advance(position as never, false);
  expect(await submission.result).toEqual({
    kind: "settled",
    operation_position: position,
    attachMany: committedReport,
    trace,
  });
  expect(intents.getPending()).toEqual([]);
});

it("preserves attachMany across transfer(true) and rebinds into recovered intents", async () => {
  const { intents, submission } = submit(committedReport, {
    generation: "G",
    seq: 12,
  });
  await tick();
  const confirmed = await intents.transfer(true);
  expect(confirmed).toHaveLength(1);
  expect(confirmed[0]?.attachMany).toEqual(committedReport);

  const recovered = createIntents({
    getThrough: () => ({ generation: "G", seq: 12 }) as never,
    publish: () => {},
    confirmed,
  });
  recovered.advance(position as never, false);
  expect(await submission.result).toEqual({
    kind: "settled",
    operation_position: position,
    attachMany: committedReport,
    trace,
  });
});

it("treats malformed batch replies without operation_position as unknown outcome", async () => {
  const { submission } = submit({ dry_run: false, totals: {} });
  const outcome = await submission.result;
  expect(outcome).toMatchObject({
    kind: "unknown",
    code: "write_outcome_unknown",
  });
});

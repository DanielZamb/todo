import { expect, it } from "@effect/vitest";
import { BatchEdgeReport } from "@todo/contract";
import { Schema } from "effect";
import { createIntents } from "../src/intents.ts";

const decodeBatch = Schema.decodeUnknownSync(BatchEdgeReport);

const generatedAt = "2030-01-01T00:00:00.000Z";
const dep = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111";
const blk = "5c1f3a7e-0b1c-4d2e-9a3b-222222222222";
const position = { generation: "G", seq: 24 };
const trace = { trace_id: "batch-dep-trace" } as never;

const dryRunReport = decodeBatch({
  generated_at: generatedAt,
  dry_run: true,
  results: [
    {
      index: 0,
      result: {
        generated_at: generatedAt,
        dependent_id: dep,
        blocker_id: blk,
        from_version: 2,
        to_version: 3,
        outcome: "added",
        seq: 24,
        warnings: [],
        dry_run: true,
      },
    },
  ],
});

const allRefusedAppliedReport = decodeBatch({
  generated_at: generatedAt,
  dry_run: false,
  results: [
    {
      index: 0,
      exit_code: 2,
      error: {
        exit_code: 2,
        exit_meaning: "validation or usage",
        generated_at: generatedAt,
        code: "dependency_cycle",
        message: "Cycle detected",
        details: {
          dependent_id: dep,
          blocker_id: dep,
          path: [dep, dep],
        },
      },
    },
  ],
});

const committedReport = decodeBatch({
  operation_position: position,
  generated_at: generatedAt,
  dry_run: false,
  results: [
    {
      index: 0,
      result: {
        generated_at: generatedAt,
        dependent_id: dep,
        blocker_id: blk,
        from_version: 2,
        to_version: 3,
        outcome: "added",
        seq: 24,
        warnings: [],
      },
    },
  ],
});

const setup = (
  reply: object,
  initialThrough = { generation: "G", seq: 20 },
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
    request: async () => reply,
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

it("settles dry-run BatchEdgeReport as unchanged while preserving batchEdges", async () => {
  const { intents, submit } = setup(dryRunReport);
  const outcome = await submit().result;
  expect(outcome).toEqual({
    kind: "unchanged",
    batchEdges: dryRunReport,
    trace,
  });
  expect(intents.getPending()).toEqual([]);
});

it("settles an applied all-refused BatchEdgeReport without operation_position as unchanged", async () => {
  const { intents, submit } = setup(allRefusedAppliedReport);
  const outcome = await submit().result;
  expect(outcome).toEqual({
    kind: "unchanged",
    batchEdges: allRefusedAppliedReport,
    trace,
  });
  expect(intents.getPending()).toEqual([]);
});

it("waits for operation_position on committed BatchEdgeReport and carries batchEdges across transfer(true)", async () => {
  const { intents, submit } = setup(committedReport);
  const submission = submit();
  await tick();
  const carried = await intents.transfer(true);
  expect(carried).toHaveLength(1);

  let nextThrough = { generation: "G", seq: 23 };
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
    batchEdges: committedReport,
    trace,
  });
});

it("does not accept partial batch-like replies without valid BatchEdgeReport shape", async () => {
  const { submit } = setup({
    dry_run: true,
    results: [{ index: 0 }],
  });
  expect((await submit().result).kind).toBe("unknown");
});

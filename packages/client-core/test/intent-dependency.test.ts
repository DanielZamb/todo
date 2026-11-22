import { expect, it } from "@effect/vitest";
import { AddedDependency, RemovedDependency } from "@todo/contract";
import { Schema } from "effect";
import { createIntents } from "../src/intents.ts";

// P1 8ee817a3: a Dependency write has two outcomes the other writes do not. An edge that was already there (or already gone)
// is answered `unchanged` with no operation position, so it settles at once instead of waiting for a patch that will not
// come; and an edge that was added answers with warnings, kept on the settled outcome until the snapshot covers its position.
// Both are read from the whole shape of a Dependency edge's reply, never from a top-level `outcome` alone: the word means
// other things elsewhere (an attachment or import row's `unchanged` is one item of a batch).
const position = { generation: "G", seq: 12 };
const dependent = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111";
const blocker = "5c1f3a7e-0b1c-4d2e-9a3b-222222222222";
const middle = "5c1f3a7e-0b1c-4d2e-9a3b-333333333333";
const edgeFields = {
  generated_at: "2030-01-01T00:00:00.000Z",
  dependent_id: dependent,
  blocker_id: blocker,
  from_version: 3,
  to_version: 4,
};
const warnings = [
  {
    code: "redundant_dependency",
    message: "This Dependency is already implied by a longer path.",
    dependent_id: dependent,
    blocker_id: blocker,
    path: [dependent, middle, blocker],
  },
];
const decodeEdge = Schema.decodeUnknownSync(
  Schema.Union([AddedDependency, RemovedDependency]),
);
// The replies the server sends, decoded through the contract as the HTTP client decodes them.
const unchangedEdge = decodeEdge({
  ...edgeFields,
  outcome: "unchanged",
  seq: null,
  warnings: [],
});
const addedEdge = decodeEdge({
  ...edgeFields,
  outcome: "added",
  seq: 12,
  operation_position: position,
  warnings,
});
const addedClean = decodeEdge({
  ...edgeFields,
  outcome: "added",
  seq: 12,
  operation_position: position,
  warnings: [],
});
const trace = { trace_id: "t" } as never;

const submit = (reply: object, through = { generation: "G", seq: 10 }) => {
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
    .submitIntent((() => undefined) as never, {
      task: "dependent" as never,
      trace,
    });
  return { intents, submission };
};
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

it("settles an unchanged edge at once, with nothing pending and no position", async () => {
  const { intents, submission } = submit(unchangedEdge);
  expect(await submission.result).toEqual({ kind: "unchanged", trace });
  expect(intents.getPending()).toEqual([]);
});

it("does not read any other reply without a position as unchanged", async () => {
  const replies: [string, object][] = [
    ["an empty reply", {}],
    ["an outcome and nothing else", { outcome: "unchanged" }],
    ["the old half of an edge", { outcome: "unchanged", seq: null }],
    [
      "an edge without its Versions",
      { outcome: "unchanged", seq: null, dependent_id: dependent },
    ],
    [
      "a batch's own word, as an attachment or import report could carry it",
      { outcome: "unchanged", items: [], totals: { unchanged: 1 } },
    ],
    ["another outcome", { outcome: "added" }],
    ["another outcome again", { outcome: "removed" }],
  ];
  for (const [name, reply] of replies) {
    const { submission } = submit(reply);
    expect([name, await submission.result]).toEqual([
      name,
      expect.objectContaining({
        kind: "unknown",
        code: "write_outcome_unknown",
      }),
    ]);
  }
});

it("keeps the warnings of an added edge on the outcome once the snapshot covers its position", async () => {
  const { submission } = submit(addedEdge, { generation: "G", seq: 12 });
  expect(await submission.result).toEqual({
    kind: "settled",
    operation_position: position,
    warnings: addedEdge.warnings,
    trace,
  });
});

it("holds the warnings while the position is not covered, then settles with them", async () => {
  const { intents, submission } = submit(addedEdge);
  await tick();
  expect(intents.getPending()).toEqual([{ id: 1, task: "dependent" }]);
  intents.advance({ generation: "G", seq: 12 } as never, false);
  expect(await submission.result).toEqual({
    kind: "settled",
    operation_position: position,
    warnings: addedEdge.warnings,
    trace,
  });
});

it("names no warnings when the edge lists none", async () => {
  const { submission } = submit(addedClean, { generation: "G", seq: 12 });
  expect(await submission.result).toEqual({
    kind: "settled",
    operation_position: position,
    trace,
  });
});

it("takes warnings only from a Dependency edge's reply", async () => {
  // A top-level `warnings` on any other reply is not a Dependency warning.
  const { submission } = submit(
    { operation_position: position, warnings },
    { generation: "G", seq: 12 },
  );
  expect(await submission.result).toEqual({
    kind: "settled",
    operation_position: position,
    trace,
  });
});

it("keeps the warnings through a transfer, like the Task a write created", async () => {
  const first = createIntents({
    getThrough: () => ({ generation: "G", seq: 10 }) as never,
    publish: () => {},
  });
  const scope = {
    commit: (run: () => void) => {
      run();
      return true;
    },
    request: async () => addedEdge,
  };
  const submission = first
    .bind(scope as never)
    .submitIntent((() => undefined) as never, { task: "dependent" as never });
  await tick();
  const carried = await first.transfer(true);
  expect(carried.map((intent) => intent.warnings)).toEqual([
    addedEdge.warnings,
  ]);
  const next = createIntents({
    getThrough: () => ({ generation: "G", seq: 10 }) as never,
    publish: () => {},
    confirmed: carried,
  });
  next.advance({ generation: "G", seq: 12 } as never, false);
  expect(await submission.result).toEqual({
    kind: "settled",
    operation_position: position,
    warnings: addedEdge.warnings,
  });
});

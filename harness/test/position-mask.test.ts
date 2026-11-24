import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import {
  type OracleBuild,
  runOracle,
  type ScenarioDriver,
} from "../src/index.ts";
import {
  isFrameIdPointer,
  isPositionPointer,
  positionValue,
} from "../src/position-key.ts";
import {
  displayMasked,
  leafAt,
  leavesToMask,
  masked,
  maskedLeaves,
  withoutLeaves,
} from "../src/position-mask.ts";
import { pointerRules, positionRules } from "../src/position-scenarios.ts";

/**
 * Position leaves inside a literal, and a stream frame's id (unit D0 of the Oracle's method parity, P1 79f92716; owner decision 2026-11-22 12:30, the L2's rulings
 * 16:36). An SSE id is the same Operation position a client sees: its order binds, its absolute value does not. A literal that holds positions inside an object is
 * compared with those leaves left out, on the rewrite, under the header, and nothing else in it is.
 */
type Json = Schema.Json;

it("knows a stream frame's id by its two last segments, and no other `id`", () => {
  for (const pointer of ["/frame/id", "/body/frame/id", "/x/0/frame/id"])
    expect(isFrameIdPointer(pointer), pointer).toBe(true);
  for (const pointer of [
    "/frame/data/id",
    "/frame/idx",
    "/frames/id",
    "/frame/id/0",
    "/id",
    "/frame",
    "",
    "/data/frame/ids",
  ])
    expect(isFrameIdPointer(pointer), pointer).toBe(false);
  expect(isPositionPointer("/frame/id")).toBe(true);
  expect(isPositionPointer("/frame/data/id")).toBe(false);
  expect(isPositionPointer("/frame/data/seq")).toBe(true);
});

it("reads a position as a non-negative integer, or a decimal string at a frame's id or `lastEventId` and nowhere else", () => {
  expect(positionValue("/body/seq", 0)).toBe(0);
  expect(positionValue("/body/seq", 12)).toBe(12);
  for (const bad of [-1, 1.5, "12", null, true, undefined, {}, [], "abc"])
    expect(positionValue("/body/seq", bad), String(bad)).toBeUndefined();
  expect(positionValue("/frame/id", "7")).toBe(7);
  expect(positionValue("/lastEventId", "12")).toBe(12);
  expect(positionValue("/frame/id", 7)).toBe(7);
  for (const bad of ["", "abc", "7a", "-7", "7.5", " 7"])
    expect(
      positionValue("/frame/id", bad),
      JSON.stringify(bad),
    ).toBeUndefined();
  // A decimal string elsewhere is a name, not a position.
  expect(positionValue("/body/seq", "7")).toBeUndefined();
  expect(positionValue("/frame/data/id", "7")).toBeUndefined();
});

it("adds the `frame-id` rule to the position list for `/frame/id` and for nothing else", () => {
  expect(positionRules).toContain("frame-id");
  expect(pointerRules("/frame/id")).toEqual(["frame-id"]);
  expect(pointerRules("/x/frame/id")).toEqual(["frame-id"]);
  expect(pointerRules("/frame/data/id")).toEqual([]);
  expect(pointerRules("/frame/data/seq")).toEqual(["seq-field"]);
  expect(pointerRules("/lastEventId")).toEqual(["last-event-id"]);
});

it("finds the leaves of a literal that hold a position, and no other", () => {
  const row = {
    seq: 12,
    kind: "read",
    count: 3,
    operation_position: { generation: "initial", seq: 9 },
    frame: { id: "5", data: { id: "9", seq: 5 } },
  };
  expect(maskedLeaves("/body/row", row)).toEqual([
    "/seq",
    "/operation_position/seq",
    "/frame/id",
    "/frame/data/seq",
  ]);
  // `count` is an integer under no position key; `generation` sits under one but is no number; `/frame/data/id` is a Task's.
  expect(maskedLeaves("/body/row", row)).not.toContain("/count");
  expect(maskedLeaves("/body/row", row)).not.toContain(
    "/operation_position/generation",
  );
  expect(maskedLeaves("/body/row", row)).not.toContain("/frame/data/id");
  // Arrays: the index is part of the pointer.
  expect(maskedLeaves("/body", [{ seq: 1 }, { seq: 2, n: 4 }])).toEqual([
    "/0/seq",
    "/1/seq",
  ]);
  // A literal that is a scalar has no leaf of its own to mask here, and an empty one has none.
  expect(maskedLeaves("/body/seq", 12)).toEqual([]);
  expect(maskedLeaves("/body", {})).toEqual([]);
  expect(maskedLeaves("/body", [])).toEqual([]);
});

it("keeps a leaf that a binding with no offset ties to another step's value, and the leaves below it", () => {
  const row = { seq: 12, original_seq: 3, below: { seq: 4 } };
  expect(maskedLeaves("/body", row, ["/original_seq"])).toEqual([
    "/seq",
    "/below/seq",
  ]);
  expect(maskedLeaves("/body", row, ["/below"])).toEqual([
    "/seq",
    "/original_seq",
  ]);
  // A pointer that merely starts the same is not below it.
  expect(maskedLeaves("/body", { seq: 1, seq_before: 2 }, ["/seq"])).toEqual([
    "/seq_before",
  ]);
});

it("compares two values with the leaves left out: the same call on both, the sentinel in their place, nothing else changed", () => {
  const value = { seq: 12, kind: "read", rows: [{ seq: 1 }, { seq: 2, k: 1 }] };
  const leaves = ["/seq", "/rows/0/seq", "/rows/1/seq"];
  expect(withoutLeaves(value, leaves)).toEqual({
    seq: masked,
    kind: "read",
    rows: [{ seq: masked }, { seq: masked, k: 1 }],
  });
  // The input is not touched, and a pointer that leads nowhere is left alone.
  expect(value.seq).toBe(12);
  expect(withoutLeaves(value, ["/nothing", "/rows/9/seq", "/kind/x"])).toEqual(
    value,
  );
  expect(withoutLeaves(undefined, leaves)).toBeUndefined();
  expect(withoutLeaves(value, [])).toBe(value);
  // `only` keeps a leaf that is not a position, for what a build showed: a string where a number belongs.
  const isNumber = (_leaf: string, found: Json) => typeof found === "number";
  expect(withoutLeaves({ seq: "x", k: 1 }, ["/seq"], isNumber)).toEqual({
    seq: "x",
    k: 1,
  });
  expect(withoutLeaves({ seq: 5, k: 1 }, ["/seq"], isNumber)).toEqual({
    seq: masked,
    k: 1,
  });
  // The same for a leaf that is itself an array element, and an element index that leads nowhere.
  expect(
    withoutLeaves({ seq: [5, "x"] }, ["/seq/0", "/seq/1", "/seq/2"], isNumber),
  ).toEqual({ seq: [masked, "x"] });
  expect(withoutLeaves({ seq: [5, 6] }, ["/seq/0", "/seq/1"])).toEqual({
    seq: [masked, masked],
  });
  // The expected and the observed value come out the same when only a masked leaf differs, and differ otherwise.
  expect(withoutLeaves({ seq: 5, kind: "a" }, ["/seq"])).toEqual(
    withoutLeaves({ seq: 99, kind: "a" }, ["/seq"]),
  );
  expect(withoutLeaves({ seq: 5, kind: "a" }, ["/seq"])).not.toEqual(
    withoutLeaves({ seq: 5, kind: "b" }, ["/seq"]),
  );
  expect(leafAt(value, "/rows/1/seq")).toBe(2);
  expect(leafAt(value, "/rows/7/seq")).toBeUndefined();
  expect(leafAt(value, "/kind/x")).toBeUndefined();
});

it("masks only on the rewrite, only under the header, only an object or an array, and keeps what a plain binding ties", () => {
  const literal = { seq: 12, kind: "read" };
  const entry = { path: "/body/row" };
  expect(leavesToMask("outcome", "rewrite", entry, literal)).toEqual(["/seq"]);
  expect(leavesToMask("outcome", "candidate", entry, literal)).toEqual([]);
  expect(leavesToMask("outcome", undefined, entry, literal)).toEqual([]);
  expect(leavesToMask(undefined, "rewrite", entry, literal)).toEqual([]);
  for (const scalar of [12, "12", null, true])
    expect(leavesToMask("outcome", "rewrite", entry, scalar)).toEqual([]);
  const related = {
    path: "/body/row",
    bindings: [{ valuePath: "/seq" }],
  };
  expect(leavesToMask("outcome", "rewrite", related, literal)).toEqual([]);
  const offset = {
    path: "/body/row",
    bindings: [{ valuePath: "/seq", seqOffset: 1 }],
  };
  expect(leavesToMask("outcome", "rewrite", offset, literal)).toEqual(["/seq"]);
});

// ---- the runner and the Oracle on fixture Scenarios ----
function build(
  source: string,
  ...observations: Json[]
): OracleBuild<{ next: number }> {
  const reply: ScenarioDriver<{ next: number }> = async ({ session }) => {
    const observed = observations[session.next++];
    if (observed === undefined) throw new Error("Fixture observation missing");
    return observed;
  };
  return {
    identity: { kind: "fixture", source },
    withSession: async (use) => use({ next: 0 }),
    drivers: { http: reply, cli: reply, sse: reply },
  };
}
const run = (document: unknown, candidate: Json[], rewrite: Json[]) =>
  runOracle(document, {
    candidate: build("candidate", ...candidate),
    rewrite: build("rewrite", ...rewrite),
  });
const scenario = (
  parity: boolean,
  ...steps: { id: string; expect: unknown[]; bindings?: unknown[] }[]
) => ({
  id: "mask-fixture",
  ...(parity && { parity: "outcome" as const }),
  steps: steps.map((each) => ({ surface: "http", input: null, ...each })),
  normalize: [],
});
const row = { path: "/body/row" };
const rowStep = (value: Json) => ({
  id: "row",
  expect: [{ ...row, value }],
});
const shows = (value: Json): Json => ({ body: { row: value } });
const literal = { seq: 12, kind: "read", count: 3 };

it("runner: the rewrite is not held to a position inside a literal object, is held to the rest, and the leaf is recorded at its full pointer", async () => {
  const result = await run(
    scenario(true, rowStep(literal)),
    [shows(literal)],
    [shows({ seq: 15, kind: "read", count: 3 })],
  );
  expect(result.candidate.result.kind).toBe("passed");
  expect(result.rewrite.result.kind).toBe("passed");
  expect(result.rewrite.result.deferredPositions).toEqual([
    {
      step: "row",
      path: "/body/row/seq",
      expected: 12,
      actual: { kind: "value", value: 15 },
    },
  ]);
  // A masked leaf that the rewrite shows as the literal says is not recorded.
  const same = await run(
    scenario(true, rowStep(literal)),
    [shows(literal)],
    [shows(literal)],
  );
  expect(same.rewrite.result.kind).toBe("passed");
  expect(same.rewrite.result.deferredPositions).toBeUndefined();
});

it("runner: a failed masked literal prints `<position>` where it left a leaf out, and compares with the sentinel, never with that text", async () => {
  expect(displayMasked({ seq: masked, k: [masked, 1], n: null })).toEqual({
    seq: "<position>",
    k: ["<position>", 1],
    n: null,
  });
  const result = await run(
    scenario(true, rowStep(literal)),
    [shows(literal)],
    [shows({ seq: 15, kind: "write", count: 3 })],
  );
  expect(result.rewrite.result.kind).toBe("failed");
  const failure =
    result.rewrite.result.kind === "failed"
      ? result.rewrite.result.failure
      : undefined;
  expect(JSON.stringify(failure)).toContain("<position>");
  expect(JSON.stringify(failure)).not.toContain("\\u0000position");
  // A rewrite that really shows the text `<position>` is a difference, not a masked leaf.
  const text = await run(
    scenario(true, rowStep(literal)),
    [shows(literal)],
    [shows({ seq: "<position>", kind: "read", count: 3 })],
  );
  expect(text.rewrite.result.kind).toBe("failed");
});

it("runner: the candidate is held to its literal object, and without the header so is the rewrite", async () => {
  const moved = shows({ ...literal, seq: 15 });
  const candidateOff = await run(
    scenario(true, rowStep(literal)),
    [moved],
    [shows(literal)],
  );
  expect(candidateOff.candidate.result.kind).toBe("failed");
  const exact = await run(
    scenario(false, rowStep(literal)),
    [shows(literal)],
    [moved],
  );
  expect(exact.rewrite.result.kind).toBe("failed");
  expect(exact.rewrite.result.deferredPositions).toBeUndefined();
});

it("runner: any other leaf of the object stays exact: a name, a count under no position key, a missing key, an extra key, another type", async () => {
  const cases: [string, Json][] = [
    ["a name", { seq: 15, kind: "write", count: 3 }],
    ["a count", { seq: 15, kind: "read", count: 4 }],
    ["a missing key", { seq: 15, kind: "read" }],
    ["an extra key", { seq: 15, kind: "read", count: 3, extra: 1 }],
    ["another type", { seq: 15, kind: ["read"], count: 3 }],
    ["the position as a string", { seq: "15", kind: "read", count: 3 }],
    ["the position as null", { seq: null, kind: "read", count: 3 }],
    ["a negative position", { seq: -1, kind: "read", count: 3 }],
    ["no position", { kind: "read", count: 3 }],
  ];
  for (const [name, rewrite] of cases) {
    const result = await run(
      scenario(true, rowStep(literal)),
      [shows(literal)],
      [shows(rewrite)],
    );
    expect(result.rewrite.result.kind, name).toBe("failed");
  }
});

it("runner: an object at a position pointer masks its positions and keeps its generation exact; a scalar there is still deferred whole", async () => {
  const position = { generation: "initial", seq: 9 };
  const at = (value: Json) => ({
    id: "write",
    expect: [{ path: "/body/operation_position", value }],
  });
  const shown = (value: Json): Json => ({
    body: { operation_position: value },
  });
  const moved = await run(
    scenario(true, at(position)),
    [shown(position)],
    [shown({ generation: "initial", seq: 14 })],
  );
  expect(moved.rewrite.result.kind).toBe("passed");
  expect(moved.rewrite.result.deferredPositions).toEqual([
    {
      step: "write",
      path: "/body/operation_position/seq",
      expected: 9,
      actual: { kind: "value", value: 14 },
    },
  ]);
  const regenerated = await run(
    scenario(true, at(position)),
    [shown(position)],
    [shown({ generation: "restored", seq: 9 })],
  );
  expect(regenerated.rewrite.result.kind).toBe("failed");
  const scalar = await run(
    scenario(true, {
      id: "write",
      expect: [{ path: "/body/operation_position/seq", value: 9 }],
    }),
    [shown(position)],
    [shown({ generation: "initial", seq: 14 })],
  );
  expect(scalar.rewrite.result.kind).toBe("passed");
});

it("runner: a literal array is masked per element, and its length and order stay exact", async () => {
  const rows = [
    { seq: 1, kind: "a" },
    { seq: 2, kind: "b" },
  ];
  const step = {
    id: "list",
    expect: [{ path: "/body/rows", value: rows as Json }],
  };
  const shown = (value: Json): Json => ({ body: { rows: value } });
  const moved = await run(
    scenario(true, step),
    [shown(rows)],
    [
      shown([
        { seq: 5, kind: "a" },
        { seq: 6, kind: "b" },
      ]),
    ],
  );
  expect(moved.rewrite.result.kind).toBe("passed");
  expect(
    moved.rewrite.result.deferredPositions?.map(({ path }) => path),
  ).toEqual(["/body/rows/0/seq", "/body/rows/1/seq"]);
  for (const [name, rewrite] of [
    [
      "swapped",
      [
        { seq: 5, kind: "b" },
        { seq: 6, kind: "a" },
      ],
    ],
    ["shorter", [{ seq: 5, kind: "a" }]],
    [
      "a position that is a string",
      [
        { seq: "5", kind: "a" },
        { seq: 6, kind: "b" },
      ],
    ],
    [
      "longer",
      [
        { seq: 5, kind: "a" },
        { seq: 6, kind: "b" },
        { seq: 7, kind: "c" },
      ],
    ],
  ] as [string, Json][]) {
    const result = await run(
      scenario(true, step),
      [shown(rows)],
      [shown(rewrite)],
    );
    expect(result.rewrite.result.kind, name).toBe("failed");
  }
});

it("runner: a leaf bound to another step's value with no offset is a relation both builds keep, and stays exact inside the object", async () => {
  const first = { id: "first", expect: [] };
  const bound = {
    id: "row",
    expect: [
      {
        ...row,
        value: { seq: null, kind: "read" },
        bindings: [
          {
            valuePath: "/seq",
            step: "first",
            path: "/body/operation_position/seq",
          },
        ],
      },
    ],
  };
  const shownFirst = (seq: number): Json => ({
    body: { operation_position: { generation: "initial", seq } },
  });
  // The rewrite numbers differently, but its row must carry the position ITS first step showed.
  const consistent = await run(
    scenario(true, first, bound),
    [shownFirst(7), shows({ seq: 7, kind: "read" })],
    [shownFirst(10), shows({ seq: 10, kind: "read" })],
  );
  expect(consistent.rewrite.result.kind).toBe("passed");
  const broken = await run(
    scenario(true, first, bound),
    [shownFirst(7), shows({ seq: 7, kind: "read" })],
    [shownFirst(10), shows({ seq: 11, kind: "read" })],
  );
  expect(broken.rewrite.result.kind).toBe("failed");
});

// ---- the Oracle ranks a frame's id ----
const frame = (id: string, seq: number, extra: Json = {}): Json => ({
  kind: "frame",
  frame: { event: "operation", id, data: { seq, ...(extra as object) } },
  lastEventId: id,
});
const steps = (...ids: string[]) =>
  scenario(true, ...ids.map((id) => ({ id, expect: [] })));
const counts = (position: number) => ({
  "position-order": position,
  "refusal-row": 0,
  "clock-tie": 0,
});

it("oracle: a frame id moves with its position and keeps its order: the same rank on both builds is a method record, never `unexpected`", async () => {
  const result = await run(
    steps("a", "b"),
    [frame("7", 7), frame("8", 8)],
    [frame("9", 9), frame("10", 10)],
  );
  expect(result.kind).toBe("matched");
  // Each frame shows three leaves that name its position: `/frame/id`, `/frame/data/seq` and `/lastEventId`.
  expect(result.methodCounts).toEqual(counts(6));
  expect(
    result.differences.map(({ step, path }) => `${step}${path}`).sort(),
  ).toEqual([
    "a/frame/data/seq",
    "a/frame/id",
    "a/lastEventId",
    "b/frame/data/seq",
    "b/frame/id",
    "b/lastEventId",
  ]);
});

it("oracle: a frame id that breaks the order, or an equality, is `unexpected`", async () => {
  const order = await run(
    steps("a", "b"),
    [frame("7", 7), frame("8", 8)],
    [frame("10", 10), frame("9", 9)],
  );
  expect(order.kind).toBe("different");
  expect(order.differences.some(({ kind }) => kind === "unexpected")).toBe(
    true,
  );
  // The same position on one build must be the same on the other: the id and the seq of one frame are one position.
  const split = await run(steps("a"), [frame("7", 7)], [frame("9", 8)]);
  expect(split.kind).toBe("different");
});

it("oracle: an id that is not a decimal string, and an `id` that is not a frame's, are compared exactly", async () => {
  const name = await run(
    steps("a"),
    [{ kind: "frame", frame: { event: "x", id: "evt-1" } }],
    [{ kind: "frame", frame: { event: "x", id: "evt-2" } }],
  );
  expect(name.kind).toBe("different");
  expect(name.methodCounts).toEqual(counts(0));
  const task = await run(
    steps("a"),
    [frame("7", 7, { id: "7" })],
    [frame("7", 7, { id: "9" })],
  );
  expect(task.kind).toBe("different");
  expect(
    task.differences.map(({ step, path, kind }) => `${step}${path} ${kind}`),
  ).toEqual(["a/frame/data/id unexpected"]);
});

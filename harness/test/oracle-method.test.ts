import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import {
  decodeScenario,
  type OracleBuild,
  runOracle,
  type ScenarioDriver,
} from "../src/index.ts";
import { runners } from "../src/position-runners.ts";
import { oneSided, positionSteps } from "../src/position-scenarios.ts";
import { defersPosition } from "../src/scenario-runner.ts";

/**
 * Parity of outcome (owner, 2026-11-22 12:30; ADR-0010, addendum): under `parity: "outcome"` the Oracle compares Operation-log positions by order. The same
 * position on one build is the same on the other and the order holds, whatever each build numbered its log; any other difference stays what it was.
 * Every case below is two runs of a Scenario with one fixed observation per step.
 */
type Json = Schema.Json;
const steps = (ids: readonly string[]) =>
  ids.map((id) => ({ id, surface: "http", input: null, expect: [] }));
const outcome = (ids: readonly string[]) => ({
  id: "method-fixture",
  parity: "outcome" as const,
  steps: steps(ids),
  normalize: [],
});
const exact = (ids: readonly string[]) => ({
  id: "method-fixture",
  steps: steps(ids),
  normalize: [],
});

function build(
  source: string,
  ...observations: (Json | "fail")[]
): OracleBuild<{ next: number }> {
  const reply: ScenarioDriver<{ next: number }> = async ({ session }) => {
    const observed = observations[session.next++];
    if (observed === undefined) throw new Error("Fixture observation missing");
    if (observed === "fail") throw new Error("fixture failure");
    return observed;
  };
  return {
    identity: { kind: "fixture", source },
    withSession: async (use) => use({ next: 0 }),
    drivers: { http: reply, cli: reply, sse: reply },
  };
}

const run = (
  document: unknown,
  candidate: (Json | "fail")[],
  rewrite: (Json | "fail")[],
) =>
  runOracle(document, {
    candidate: build("candidate", ...candidate),
    rewrite: build("rewrite", ...rewrite),
  });

const write = (seq: number, generation = "initial") => ({
  status: 200,
  body: { operation_position: { generation, seq } },
});
const value = (item: Json) => ({ kind: "value", value: item });
const missing = { kind: "missing" };
const counts = (position = 0) => ({
  "position-order": position,
  "refusal-row": 0,
  "clock-tie": 0,
});

it("accepts a position that moved when the order and the equality hold: one extra row between two observed writes", async () => {
  const result = await run(
    outcome(["a", "b"]),
    [write(7), write(8)],
    [write(7), write(9)],
  );
  expect(result.kind).toBe("matched");
  expect(result.methodCounts).toEqual(counts(1));
  expect(result.differences).toEqual([
    {
      step: "b",
      path: "/body/operation_position/seq",
      kind: "method",
      class: "position-order",
      candidate: value(8),
      rewrite: value(9),
    },
  ]);
});

// P1 79f92716, D0c: `seq_delta` is the difference of two positions, not a position (position-key.ts). Read as one, a delta of 0 was ranked among the true positions and equalled
// the daily Snapshot's seq 0 on candidate 15 and not on the rewrite (which takes it at 1): every position leaf of the step was `unexpected`.
it("compares a seq_delta exactly: a delta of 0 does not join the positions, so it cannot equal the daily Snapshot's seq", async () => {
  const listing = (first: number) => ({
    status: 200,
    body: { snapshots: [{ seq: first }, { seq: 5 }, { seq: 6 }] },
  });
  const report = (delta: number) => ({
    status: 200,
    body: { seq_before: 6, seq_after: 6 + delta, seq_delta: delta },
  });
  const same = await run(
    outcome(["files", "restore"]),
    [listing(0), report(0)],
    [listing(1), report(0)],
  );
  expect(same.kind).toBe("matched");
  expect(same.methodCounts).toEqual(counts(1));
  expect(same.differences.map(({ step, path }) => `${step}${path}`)).toEqual([
    "files/body/snapshots/0/seq",
  ]);
});

it("takes a seq_delta that differs between the builds as unexpected, for a ruling, and not as a position that moved", async () => {
  const report = (delta: number) => ({
    status: 200,
    body: { seq_before: 10, seq_after: 10 + delta, seq_delta: delta },
  });
  for (const [candidate, rewrite] of [
    [-4, -3],
    [0, 1],
  ] as const) {
    const result = await run(
      outcome(["restore"]),
      [report(candidate)],
      [report(rewrite)],
    );
    expect(result.kind, `${candidate} against ${rewrite}`).toBe("different");
    expect(result.differences).toContainEqual(
      expect.objectContaining({
        step: "restore",
        path: "/body/seq_delta",
        kind: "unexpected",
      }),
    );
    expect(result.methodCounts["position-order"]).toBeGreaterThanOrEqual(0);
  }
});

it("accepts the daily Snapshot's seq 0 against 1 as the first of both", async () => {
  const listing = (first: number) => ({
    status: 200,
    body: { snapshots: [{ seq: first }, { seq: 5 }, { seq: 6 }] },
  });
  const result = await run(outcome(["files"]), [listing(0)], [listing(1)]);
  expect(result.kind).toBe("matched");
  expect(result.methodCounts).toEqual(counts(1));
  expect(result.differences).toEqual([
    {
      step: "files",
      path: "/body/snapshots/0/seq",
      kind: "method",
      class: "position-order",
      candidate: value(0),
      rewrite: value(1),
    },
  ]);
});

it("keeps every leaf exact without the header: the same pair is `different`", async () => {
  const result = await run(
    exact(["a", "b"]),
    [write(7), write(8)],
    [write(7), write(9)],
  );
  expect(result.kind).toBe("different");
  expect(result.methodCounts).toEqual(counts());
  expect(result.differences).toEqual([
    {
      step: "b",
      path: "/body/operation_position/seq",
      kind: "unexpected",
      candidate: value(8),
      rewrite: value(9),
    },
  ]);
});

it("P1: two History rows in the other order are unexpected", async () => {
  const history = (first: number, second: number) => ({
    status: 200,
    body: [{ seq: first }, { seq: second }],
  });
  const result = await run(
    outcome(["history"]),
    [history(3, 4)],
    [history(4, 3)],
  );
  expect(result.kind).toBe("different");
  expect(result.methodCounts).toEqual(counts());
  expect(result.differences.map(({ path, kind }) => [path, kind])).toEqual([
    ["/body/0/seq", "unexpected"],
    ["/body/1/seq", "unexpected"],
  ]);
});

it("P4: the order binds across steps, not only inside one step", async () => {
  const result = await run(
    outcome(["a", "b"]),
    [write(7), write(8)],
    [write(8), write(7)],
  );
  expect(result.kind).toBe("different");
  expect(result.differences.map(({ step, kind }) => [step, kind])).toEqual([
    ["a", "unexpected"],
    ["b", "unexpected"],
  ]);
});

it("P2: a position that is one on the candidate and two on the rewrite is unexpected", async () => {
  // The write's reply and the History row name the same position on the candidate; the rewrite shows two.
  const result = await run(
    outcome(["write", "history"]),
    [write(7), { status: 200, body: [{ seq: 7 }] }],
    [write(7), { status: 200, body: [{ seq: 8 }] }],
  );
  expect(result.kind).toBe("different");
  expect(result.differences).toEqual([
    {
      step: "history",
      path: "/body/0/seq",
      kind: "unexpected",
      candidate: value(7),
      rewrite: value(8),
    },
  ]);
  expect(result.methodCounts).toEqual(counts());
});

it("P3: only a position key is ranked: a Version, a row Version or a count that differs stays unexpected", async () => {
  const reply = (version: number, rowVersion: number, count: number) => ({
    status: 200,
    body: { version, row_version: rowVersion, count },
  });
  const result = await run(
    outcome(["show"]),
    [reply(2, 3, 4)],
    [reply(3, 4, 5)],
  );
  expect(result.kind).toBe("different");
  expect(result.methodCounts).toEqual(counts());
  expect(result.differences.map(({ path, kind }) => [path, kind])).toEqual([
    ["/body/count", "unexpected"],
    ["/body/row_version", "unexpected"],
    ["/body/version", "unexpected"],
  ]);
});

// What is in and what is out of the rank domain (P1 79f92716, D0b; the L2 and the L3, 2026-11-22 16:53). A Task's History is output a client reads, its rows of refused
// attempts included, so their order binds. Out: the rows of an audit read, whose count is the builds' own, and an `AuthAttemptRejected` row wherever it appears.
const historyRow = (seq: number, kind = "TaskAttemptRejected") => ({
  status: 200,
  body: [{ seq, outcome: "rejected", event: { kind } }],
});

it("P5: a History row of a refused attempt is ranked with the accepted rows: where it sits among them binds", async () => {
  // The candidate's refusal row comes before the write it follows in the rewrite: an order break, not a gap.
  const result = await run(
    outcome(["rows", "next"]),
    [historyRow(6), write(7)],
    [historyRow(8), write(7)],
  );
  expect(result.kind).toBe("different");
  expect(result.differences.some(({ kind }) => kind === "unexpected")).toBe(
    true,
  );
  expect(result.differences.find(({ step }) => step === "rows")).toMatchObject({
    kind: "unexpected",
    candidate: value(6),
    rewrite: value(8),
  });
});

it("P5: a gap before a History refusal row is no break: the order holds, and it is a position-order record", async () => {
  const result = await run(
    outcome(["rows", "next"]),
    [historyRow(6), write(7)],
    [historyRow(6), write(8)],
  );
  expect(result.kind).toBe("matched");
  expect(result.methodCounts).toEqual(counts(1));
  expect(result.differences).toMatchObject([
    {
      step: "next",
      kind: "method",
      class: "position-order",
      candidate: value(7),
      rewrite: value(8),
    },
  ]);
  // The row itself may move when the order holds.
  const moved = await run(
    outcome(["rows", "next"]),
    [historyRow(6), write(7)],
    [historyRow(9), write(10)],
  );
  expect(moved.kind).toBe("matched");
  expect(moved.methodCounts).toEqual(counts(2));
});

it("P5: any `*AttemptRejected` or `*DeletionRejected` History event that is not an authentication refusal is ranked too", async () => {
  for (const kind of [
    "TaskAttemptRejected",
    "ProfileDeletionRejected",
    "ProjectAttemptRejected",
  ]) {
    const result = await run(
      outcome(["history", "next"]),
      [historyRow(9, kind), write(5)],
      [historyRow(4, kind), write(6)],
    );
    // Ranked: 9 then 5 on the candidate, 4 then 6 on the rewrite, so both leaves break the order.
    expect(result.kind, kind).toBe("different");
    expect(
      result.differences.filter(
        ({ step, kind: k }) => step === "next" && k === "unexpected",
      ),
      kind,
    ).toHaveLength(1);
  }
});

it("P5b: an AuthAttemptRejected row is out of the domain wherever it appears: its own position stays exact, and the rank of a write is not decided by it", async () => {
  // The candidate's authentication refusal sits after the write, the rewrite's before it: with the row ranked the write would be rank 1 and rank 2.
  const result = await run(
    outcome(["rows", "next"]),
    [historyRow(9, "AuthAttemptRejected"), write(5)],
    [historyRow(4, "AuthAttemptRejected"), write(6)],
  );
  expect(result.differences.find(({ step }) => step === "next")).toMatchObject({
    kind: "method",
    candidate: value(5),
    rewrite: value(6),
  });
  expect(result.differences.find(({ step }) => step === "rows")).toMatchObject({
    kind: "unexpected",
    candidate: value(9),
    rewrite: value(4),
  });
  expect(result.kind).toBe("different");
});

it("P5c: the leaves of an audit read are out of the domain: a build with another count of refusal rows does not move the rank of a write", async () => {
  const audit = {
    id: "rows",
    surface: "http",
    input: { kind: "auth-rejections", profile: "m63-a" },
    expect: [],
  };
  const document = {
    id: "audit-fixture",
    parity: "outcome" as const,
    steps: [audit, { id: "next", surface: "http", input: null, expect: [] }],
    normalize: [],
  };
  const auditRows = (...seqs: number[]) => ({
    rows: seqs.map((seq) => ({
      seq,
      action: "authenticate",
      outcome: "rejected",
    })),
  });
  // The candidate's refusal rows sit at 9 and 10, after the write; the rewrite's, one row only, before it.
  const result = await run(
    document,
    [auditRows(9, 10), write(5)],
    [auditRows(4), write(6)],
  );
  expect(result.kind).toBe("matched");
  expect(result.rewrite.result.auditReads).toEqual([
    { step: "rows", missing: [] },
  ]);
  expect(result.differences.find(({ step }) => step === "next")).toMatchObject({
    kind: "method",
    class: "position-order",
  });
  expect(result.differences.find(({ step }) => step === "rows")).toMatchObject({
    kind: "method",
    class: "refusal-row",
  });
});

it("P5d: a skipped audit read still says which generation the leaves after it belong to", async () => {
  const document = {
    id: "audit-generation",
    parity: "outcome" as const,
    steps: [
      { id: "a", surface: "http", input: null, expect: [] },
      {
        id: "rows",
        surface: "http",
        input: { kind: "auth-rejections", profile: "m63-a" },
        expect: [],
      },
      { id: "b", surface: "http", input: null, expect: [] },
    ],
    normalize: [],
  };
  const rows = { rows: [], generation: "h" };
  const after = (seq: number) => ({
    status: 200,
    body: { operation_position: { seq } },
  });
  // The audit read opens generation "h": `b` is in its own rank space, so 5 then 3 on one build and 3 then 5 on the other is no break. Were the generation of a
  // skipped step lost, `b` would share a's space and the two builds would rank the pair in opposite orders.
  const result = await run(
    document,
    [write(5, "g"), rows, after(3)],
    [write(3, "g"), rows, after(5)],
  );
  expect(result.kind).toBe("matched");
  expect(result.methodCounts).toEqual(counts(2));
});

it("P2: equality broken at the leaf whose own value did not move: M and L are 3 and 5 on the candidate and both 5 on the rewrite", async () => {
  // M's ranks are 1 and 1, so M is absorbed as a method difference; L is 5 on both builds, at ranks 2 and 1. L's step is deep-equal, so the walk
  // never reaches it, and the Oracle must still say `unexpected`: M differs from L on the candidate and equals it on the rewrite.
  const result = await run(
    outcome(["m", "l"]),
    [write(3), write(5)],
    [write(5), write(5)],
  );
  expect(result.kind).toBe("different");
  expect(result.methodCounts).toEqual(counts(1));
  expect(result.differences).toEqual([
    {
      step: "m",
      path: "/body/operation_position/seq",
      kind: "method",
      class: "position-order",
      candidate: value(3),
      rewrite: value(5),
    },
    {
      step: "l",
      path: "/body/operation_position/seq",
      kind: "unexpected",
      candidate: value(5),
      rewrite: value(5),
    },
  ]);
});

it("P2: the same equality break with M and L in one step, where the walk does reach L", async () => {
  const both = (m: number, l: number) => ({
    status: 200,
    body: { first: { seq: m }, second: { seq: l } },
  });
  const result = await run(outcome(["one"]), [both(3, 5)], [both(5, 5)]);
  expect(result.kind).toBe("different");
  expect(result.methodCounts).toEqual(counts(1));
  expect(result.differences.map(({ path, kind }) => [path, kind])).toEqual([
    ["/body/first/seq", "method"],
    ["/body/second/seq", "unexpected"],
  ]);
});

it("P6: a leaf one build lacks is its own difference and does not move a rank", async () => {
  // Step b shows a position on the candidate only. Ranking it would put the candidate's 9 at rank 3 against the rewrite's 10 at rank 2.
  const result = await run(
    outcome(["a", "b", "c"]),
    [write(7), write(8), write(9)],
    [write(7), { status: 200, body: {} }, write(10)],
  );
  expect(result.kind).toBe("different");
  expect(result.methodCounts).toEqual(counts(1));
  expect(result.differences).toEqual([
    {
      step: "b",
      path: "/body/operation_position",
      kind: "unexpected",
      candidate: value({ generation: "initial", seq: 8 }),
      rewrite: missing,
    },
    {
      step: "c",
      path: "/body/operation_position/seq",
      kind: "method",
      class: "position-order",
      candidate: value(9),
      rewrite: value(10),
    },
  ]);
});

it("ranks each generation apart: a Restore's new generation starts its own space on both builds", async () => {
  const result = await run(
    outcome(["before", "restore", "after"]),
    [write(5), write(1, "restored"), write(2, "restored")],
    [write(6), write(3, "restored"), write(4, "restored")],
  );
  expect(result.kind).toBe("matched");
  expect(result.methodCounts).toEqual(counts(3));
});

it("puts a listing read before the first write in the first generation: the order between them binds", async () => {
  const history = (seq: number) => ({ status: 200, body: [{ seq }] });
  // The candidate's row is after its write (9 against 5) and the rewrite's before its write (4 against 6): one space, so the order differs.
  const result = await run(
    outcome(["listing", "write"]),
    [history(9), write(5)],
    [history(4), write(6)],
  );
  expect(result.kind).toBe("different");
  expect(result.methodCounts).toEqual(counts());
  expect(result.differences.map(({ step, kind }) => [step, kind])).toEqual([
    ["listing", "unexpected"],
    ["write", "unexpected"],
  ]);
});

it("pairs only leaves of the same generation index: a build that restored where the other did not is unexpected", async () => {
  const result = await run(
    outcome(["a", "b"]),
    [write(5), write(6, "restored")],
    [write(5), write(6)],
  );
  expect(result.kind).toBe("different");
  expect(
    result.differences.map(({ step, path, kind }) => [step, path, kind]),
  ).toEqual([["b", "/body/operation_position/generation", "unexpected"]]);
});

it("reads a leaf of 0, a decimal `lastEventId` and the other position keys", async () => {
  const frame = (id: string, since: number, known: number) => ({
    status: 200,
    body: { lastEventId: id, position: { seq: since }, known_seq: known },
  });
  const result = await run(
    outcome(["x", "y"]),
    [frame("12", 0, 3), frame("14", 1, 4)],
    [frame("13", 1, 5), frame("15", 2, 6)],
  );
  expect(result.kind).toBe("matched");
  expect(result.methodCounts).toEqual(counts(6));
  expect(new Set(result.differences.map(({ path }) => path))).toEqual(
    new Set(["/body/lastEventId", "/body/position/seq", "/body/known_seq"]),
  );
});

it("gives no ranks to an incomplete run: it stays incomplete and records no method difference", async () => {
  const result = await run(
    outcome(["a", "b"]),
    [write(7), write(8)],
    [write(7), "fail"],
  );
  expect(result.kind).toBe("incomplete");
  expect(result.methodCounts).toEqual(counts());
});

it("ranks equal values at one rank: a position shown twice is one position", async () => {
  const result = await run(
    outcome(["write", "history"]),
    [write(7), { status: 200, body: [{ seq: 7 }] }],
    [write(9), { status: 200, body: [{ seq: 9 }] }],
  );
  expect(result.kind).toBe("matched");
  expect(result.methodCounts).toEqual(counts(2));
});

it("binding intact under the rule: an accepted History row missing, extra, an exit code, a body leaf, a Version and a status are all unexpected", async () => {
  const accepted = (seq: number, kind: string) => ({
    seq,
    outcome: "committed",
    event: { kind },
  });
  const cases: [string, Json, Json][] = [
    [
      "a row missing",
      { body: [accepted(3, "A"), accepted(4, "B")] },
      { body: [accepted(3, "A")] },
    ],
    [
      "a row extra",
      { body: [accepted(3, "A")] },
      { body: [accepted(3, "A"), accepted(4, "B")] },
    ],
    ["an exit code", { exitCode: 0 }, { exitCode: 1 }],
    ["a body leaf", { body: { title: "a" } }, { body: { title: "b" } }],
    ["a Version", { body: { version: 2 } }, { body: { version: 3 } }],
    ["a status", { status: 200 }, { status: 404 }],
  ];
  for (const [name, candidate, rewrite] of cases) {
    const result = await run(outcome(["step"]), [candidate], [rewrite]);
    expect(result.kind, name).toBe("different");
    expect(result.methodCounts, name).toEqual(counts());
    expect(
      result.differences.every(({ kind }) => kind === "unexpected"),
      name,
    ).toBe(true);
  }
});

it("reads the header: `parity` takes `outcome` and nothing else", () => {
  expect(decodeScenario(outcome(["a"])).parity).toBe("outcome");
  expect(decodeScenario(exact(["a"])).parity).toBeUndefined();
  expect(() => decodeScenario({ ...exact(["a"]), parity: "exact" })).toThrow();
});

// ---- the runner: a literal absolute position describes candidate 15's numbering ----
const expecting = (
  parity: boolean,
  ...steps: { id: string; expect: unknown[]; bindings?: unknown[] }[]
) => ({
  id: "method-fixture",
  ...(parity && { parity: "outcome" as const }),
  steps: steps.map((each) => ({ surface: "http", input: null, ...each })),
  normalize: [],
});
const seqPath = "/body/operation_position/seq";
const literal = (value: number) => ({ path: seqPath, value });

it("runner: a literal position the rewrite does not show is no failure under the header; the Oracle decides by order", async () => {
  const result = await run(
    expecting(true, { id: "a", expect: [literal(7)] }),
    [write(7)],
    [write(9)],
  );
  expect(result.kind).toBe("matched");
  expect(result.methodCounts).toEqual(counts(1));
  expect(result.rewrite.result.kind).toBe("passed");
  expect(result.rewrite.result.deferredPositions).toEqual([
    { step: "a", path: seqPath, expected: 7, actual: value(9) },
  ]);
  expect(result.candidate.result.deferredPositions).toBeUndefined();
});

it("runner: the candidate is still held to its literal position, under the header", async () => {
  const result = await run(
    expecting(true, { id: "a", expect: [literal(7)] }),
    [write(8)],
    [write(8)],
  );
  expect(result.kind).toBe("incomplete");
  expect(result.candidate.result.kind).toBe("failed");
});

it("runner: without the header both builds are held to the literal", async () => {
  const result = await run(
    expecting(false, { id: "a", expect: [literal(7)] }),
    [write(7)],
    [write(9)],
  );
  expect(result.kind).toBe("incomplete");
  expect(result.rewrite.result.kind).toBe("failed");
  expect(result.rewrite.result.deferredPositions).toBeUndefined();
});

it("runner: which expectations are deferred: a literal or a `seqOffset` position on the rewrite, under the header, and nothing else", () => {
  const entry = (path: string, bindings?: unknown[]) =>
    ({ path, value: 7, ...(bindings && { bindings }) }) as never;
  const offset = [{ valuePath: "", step: "a", path: seqPath, seqOffset: 1 }];
  const relation = [{ valuePath: "", step: "a", path: seqPath }];
  expect(defersPosition("outcome", "rewrite", entry(seqPath))).toBe(true);
  expect(defersPosition("outcome", "rewrite", entry(seqPath, offset))).toBe(
    true,
  );
  expect(defersPosition("outcome", "rewrite", entry("/body/0/seq"))).toBe(true);
  expect(defersPosition("outcome", "rewrite", entry(seqPath, relation))).toBe(
    false,
  );
  expect(defersPosition("outcome", "rewrite", entry("/body/version"))).toBe(
    false,
  );
  expect(defersPosition("outcome", "candidate", entry(seqPath))).toBe(false);
  expect(defersPosition("outcome", undefined, entry(seqPath))).toBe(false);
  expect(defersPosition(undefined, "rewrite", entry(seqPath))).toBe(false);
  expect(
    defersPosition("outcome", "rewrite", {
      path: seqPath,
      arrayLength: 1,
    } as never),
  ).toBe(false);
});

it("runner: a position that must equal another observed position, and any non-position literal, stay checked on the rewrite", async () => {
  const same = {
    id: "b",
    expect: [
      {
        path: seqPath,
        value: null,
        bindings: [{ valuePath: "", step: "a", path: seqPath }],
      },
    ],
  };
  const related = await run(
    expecting(true, { id: "a", expect: [] }, same),
    [write(7), write(7)],
    [write(9), write(10)],
  );
  expect(related.rewrite.result.kind).toBe("failed");
  const version = await run(
    expecting(true, { id: "a", expect: [{ path: "/body/version", value: 2 }] }),
    [{ status: 200, body: { version: 2 } }],
    [{ status: 200, body: { version: 3 } }],
  );
  expect(version.rewrite.result.kind).toBe("failed");
  expect(version.kind).toBe("incomplete");
});

/**
 * The end state of the opt-in (the L2, 2026-11-22 16:36, option (b)): every Scenario that does NOT carry `"parity": "outcome"` is named here, by group and by why. A
 * Scenario that gains the header leaves its group; a new Scenario file is in neither list until someone says where it belongs on purpose.
 */
const withoutHeader = {
  "seeded runner staged": [
    "http-m51-catalog-views-ordinary",
    "http-m55-dependencies",
  ],
  "no position leaf": [
    "cli-m66-candidate-identity",
    "cli-m66-reset-passphrase",
    "http-m53-quick-add",
    "m2-9-scoped-token",
    "m6-5-profile-list",
  ],
  "one-sided": [
    "http-m54-catalog-stamp-upgrade",
    "http-m63-catalog-stamp-upgrade",
    "http-m66-catalog-stamp-upgrade",
    "http-m63-purge-contract",
    "m48-electron-task-history",
  ],
} as const;

it("names every Scenario file that carries no header, by group; every other one carries `outcome`", () => {
  const directory = new URL("../scenarios/", import.meta.url);
  const files = readdirSync(directory).filter((name) => name.endsWith(".json"));
  expect(files).toHaveLength(34);
  const documents = new Map(
    files.map((name) => [
      name.replace(/\.json$/u, ""),
      JSON.parse(readFileSync(new URL(name, directory), "utf8")) as {
        parity?: string;
      },
    ]),
  );
  const named = Object.values(withoutHeader).flat();
  expect(new Set(named).size).toBe(named.length);
  expect(named).toHaveLength(12);
  for (const id of named) expect(documents.has(id), id).toBe(true);
  for (const [id, document] of documents) {
    if (named.includes(id as never))
      expect(document.parity, id).toBeUndefined();
    else expect(document.parity, id).toBe("outcome");
  }
  expect(
    [...documents.keys()].filter((id) => !named.includes(id as never)).length,
  ).toBe(22);
  // The groups say something checkable: the one-sided ones are named so in the position list, the ones waiting for a runner have none, and the ones with no
  // position leaf hold no step that compares a position.
  for (const id of withoutHeader["one-sided"])
    expect(oneSided.has(id), id).toBe(true);
  for (const id of withoutHeader["seeded runner staged"])
    expect(runners.get(id)?.kind ?? "none", id).toBe("seeded-oracle");
  for (const id of withoutHeader["no position leaf"])
    expect(positionSteps(documents.get(id) as never), id).toEqual([]);
});

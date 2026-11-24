import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import {
  type OracleBuild,
  runOracle,
  type ScenarioDriver,
} from "../src/index.ts";

/**
 * Refusal rows in the Oracle (unit B of the Oracle's method parity, P1 b601c5b4; owner decision 2026-11-22 12:30): under `parity: "outcome"` the rows an
 * audit read returned are each build's own, and what binds is that every server-reached refusal has one on the rewrite. A candidate with none is a
 * note (`method`, `refusal-row`). Every case is two runs of a Scenario with one fixed observation per step.
 */
type Json = Schema.Json;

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

const refuse = (id: string, profile = "m63-a") => ({
  id,
  surface: "http",
  input: {
    kind: "request",
    method: "GET",
    segments: ["profiles", profile, "tasks"],
  },
  expect: [],
});
const audit = (
  id: string,
  filter: Record<string, string> = { profile: "m63-a" },
  kind = "auth-rejections",
) => ({
  id,
  surface: "http",
  input: { kind, ...filter },
  expect: [],
});
const scenario = (parity: boolean, ...steps: unknown[]) => ({
  id: "refusal-oracle",
  ...(parity && { parity: "outcome" as const }),
  steps,
  normalize: [],
});
const refused = {
  status: 403,
  body: { _tag: "Forbidden", message: "profile_scope" },
};
const row = (action: string, seq = 4) => ({
  seq,
  action,
  detail: "profile_scope",
  outcome: "rejected",
  reason: "auth",
  actor: "credential-1",
});
const seen = (...each: Json[]) => ({ rows: each });
const counts = (rowClass = 0) => ({
  "position-order": 0,
  "refusal-row": rowClass,
  "clock-tie": 0,
});
const stamp = (step: string, profile = "m63-a") => ({
  step,
  actor: "credential",
  profile,
});

it("accepts rows that differ in number, label and position when each build recorded the refusal", async () => {
  const result = await run(
    scenario(true, refuse("refuse"), audit("rows")),
    [refused, seen(row("read"))],
    [refused, seen(row("authenticate", 6), row("authenticate", 7))],
  );
  expect(result.kind).toBe("matched");
  expect(result.methodCounts).toEqual(counts(1));
  expect(result.differences).toHaveLength(1);
  expect(result.differences[0]).toMatchObject({
    step: "rows",
    path: "/rows",
    kind: "method",
    class: "refusal-row",
  });
});

it("fails a refusal the rewrite recorded no row for, and says which one", async () => {
  const result = await run(
    scenario(true, refuse("refuse"), audit("rows")),
    [refused, seen(row("read"))],
    [refused, seen()],
  );
  expect(result.kind).toBe("different");
  const unexpected = result.differences.filter(
    ({ kind }) => kind === "unexpected",
  );
  expect(unexpected).toEqual([
    {
      step: "rows",
      path: "/rows",
      kind: "unexpected",
      candidate: { kind: "value", value: { refusalsWithoutRow: [] } },
      rewrite: {
        kind: "value",
        value: { refusalsWithoutRow: [stamp("refuse")] },
      },
    },
  ]);
});

it("fails a refusal whose rows are all another Profile's, and one under a Profile no row names", async () => {
  const other = { ...row("read"), profile: "m63-z" };
  const result = await run(
    scenario(true, refuse("refuse"), audit("rows", {})),
    [refused, seen({ ...row("read"), profile: "m63-a" })],
    [refused, seen(other)],
  );
  expect(result.kind).toBe("different");
  expect(result.differences.some(({ kind }) => kind === "unexpected")).toBe(
    true,
  );
});

it("keeps a candidate with no row a note: its own CLI refuses some cases itself", async () => {
  const result = await run(
    scenario(true, refuse("refuse"), audit("rows")),
    [refused, seen()],
    [refused, seen(row("authenticate"))],
  );
  expect(result.kind).toBe("matched");
  // The rows differ (0 against 1) and the candidate's refusal has no row: two notes at the audit step, no failure.
  expect(result.methodCounts).toEqual(counts(2));
  expect(result.differences.map(({ kind }) => kind)).toEqual([
    "method",
    "method",
  ]);
  expect(result.differences[1]).toEqual({
    step: "rows",
    path: "/rows",
    kind: "method",
    class: "refusal-row",
    candidate: {
      kind: "value",
      value: { refusalsWithoutRow: [stamp("refuse")] },
    },
    rewrite: { kind: "value", value: { refusalsWithoutRow: [] } },
  });
});

it("covers a deduped repeat: three refusals in one minute leave one row, and that row covers all three", async () => {
  const result = await run(
    scenario(
      true,
      refuse("one"),
      refuse("two"),
      refuse("three"),
      audit("rows"),
    ),
    [
      refused,
      refused,
      refused,
      seen(row("read", 4), row("read", 5), row("read", 6)),
    ],
    [refused, refused, refused, seen(row("authenticate", 9))],
  );
  expect(result.kind).toBe("matched");
});

it("judges a refusal only where a read could show it: another Profile's read leaves it a note on the run, not a failure", async () => {
  const result = await run(
    scenario(true, refuse("refuse"), audit("rows", { profile: "m63-z" })),
    [refused, seen()],
    [refused, seen()],
  );
  expect(result.kind).toBe("matched");
  expect(result.rewrite.result.unjudgedRefusals).toEqual([stamp("refuse")]);
  expect(result.candidate.result.unjudgedRefusals).toEqual([stamp("refuse")]);
});

it("keeps every leaf of the audit step outside the rows exact, and rows exact without the header", async () => {
  const outside = await run(
    scenario(true, refuse("refuse"), audit("rows")),
    [refused, { ...seen(row("read")), extra: 1 }],
    [refused, { ...seen(row("read")), extra: 2 }],
  );
  expect(outside.kind).toBe("different");
  expect(outside.differences).toMatchObject([
    { step: "rows", path: "/extra", kind: "unexpected" },
  ]);
  const exact = await run(
    scenario(false, refuse("refuse"), audit("rows")),
    [refused, seen(row("read"))],
    [refused, seen(row("authenticate"))],
  );
  expect(exact.kind).toBe("different");
  expect(exact.methodCounts).toEqual(counts());
  expect(exact.differences.every(({ kind }) => kind === "unexpected")).toBe(
    true,
  );
});

it("treats only `auth-rejections` as an audit read: the rows of another step kind stay exact", async () => {
  const result = await run(
    scenario(
      true,
      refuse("refuse"),
      audit("rows", { profile: "m63-a" }, "rejections"),
    ),
    [refused, seen(row("read"))],
    [refused, seen(row("authenticate"))],
  );
  expect(result.kind).toBe("different");
  expect(result.methodCounts).toEqual(counts());
});

it("does not stamp what the CLI answered itself, nor a refusal that was no refusal", async () => {
  const local = {
    id: "cli-local",
    surface: "cli",
    input: { argv: ["move", "x", "--to", "m63-a", "--profile", "m63-a"] },
    expect: [],
  };
  const result = await run(
    scenario(true, local, refuse("fine"), audit("rows")),
    [
      {
        exitCode: 2,
        output: {
          kind: "json",
          value: {
            code: "invalid_args",
            message: "--to must name another Profile",
          },
        },
      },
      { status: 200, body: {} },
      seen(),
    ],
    [
      {
        exitCode: 2,
        output: {
          kind: "json",
          value: {
            code: "invalid_args",
            message: "--to must name another Profile",
          },
        },
      },
      { status: 200, body: {} },
      seen(),
    ],
  );
  expect(result.kind).toBe("matched");
  expect(result.rewrite.result.auditReads).toEqual([
    { step: "rows", missing: [] },
  ]);
  expect(result.rewrite.result.unjudgedRefusals).toBeUndefined();
});

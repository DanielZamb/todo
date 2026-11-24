import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import {
  type OracleBuild,
  runOracle,
  type ScenarioDriver,
} from "../src/index.ts";
import { defersPosition } from "../src/scenario-runner.ts";

/**
 * Refusal rows under `parity: "outcome"` (unit B of the Oracle's method parity, P1 b601c5b4; owner decision 2026-11-22 12:30): the runner stamps each
 * server-reached refusal and settles it against the rows an audit read returns, and a literal row expectation describes candidate 15's rows. Every case
 * is two runs of a Scenario with one fixed observation per step.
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

const refusedRead = {
  id: "refuse",
  surface: "http",
  input: {
    kind: "request",
    method: "GET",
    segments: ["profiles", "m63-a", "tasks"],
  },
  expect: [{ path: "/status", value: 403 }],
};
const rows = (...expect: unknown[]) => ({
  id: "rows",
  surface: "http",
  input: { kind: "auth-rejections", profile: "m63-a" },
  expect,
});
const scenario = (parity: boolean, ...steps: unknown[]) => ({
  id: "refusal-fixture",
  ...(parity && { parity: "outcome" as const }),
  steps,
  normalize: [],
});
const refused = {
  status: 403,
  body: { _tag: "Forbidden", message: "profile_scope" },
};
const rowOf = (action: string, seq = 4) => ({
  seq,
  action,
  detail: "profile_scope",
  outcome: "rejected",
  reason: "auth",
  actor: "credential-1",
});
const seen = (...each: Json[]) => ({ rows: each, operations: each.length });
const literalRows = [
  { path: "/rows/0/seq", value: 4 },
  { path: "/rows/0/action", value: "read" },
  { path: "/rows", arrayLength: 1 },
];

it("runner: under the header the rewrite's rows are not held to the candidate's literals, and each deferral is recorded", async () => {
  const result = await run(
    scenario(true, refusedRead, rows(...literalRows)),
    [refused, seen(rowOf("read"))],
    // One more row than the candidate, labelled and numbered differently.
    [refused, seen(rowOf("authenticate", 6), rowOf("authenticate", 7))],
  );
  expect(result.rewrite.result.kind).toBe("passed");
  expect(result.candidate.result.kind).toBe("passed");
  expect(result.rewrite.result.deferredPositions).toEqual([
    {
      step: "rows",
      path: "/rows/0/seq",
      expected: 4,
      actual: { kind: "value", value: 6 },
    },
    {
      step: "rows",
      path: "/rows/0/action",
      expected: "read",
      actual: { kind: "value", value: "authenticate" },
    },
    {
      step: "rows",
      path: "/rows",
      expected: { arrayLength: 1 },
      actual: {
        kind: "value",
        value: [rowOf("authenticate", 6), rowOf("authenticate", 7)],
      },
    },
  ]);
});

it("runner: the candidate is still held to its literal rows, and without the header so is the rewrite", async () => {
  const candidateOff = await run(
    scenario(true, refusedRead, rows(...literalRows)),
    [refused, seen(rowOf("authenticate"))],
    [refused, seen(rowOf("read"))],
  );
  expect(candidateOff.candidate.result.kind).toBe("failed");
  const exact = await run(
    scenario(false, refusedRead, rows(...literalRows)),
    [refused, seen(rowOf("read"))],
    [refused, seen(rowOf("authenticate"))],
  );
  expect(exact.rewrite.result.kind).toBe("failed");
  expect(exact.rewrite.result.auditReads).toBeUndefined();
});

it("runner: the run records each audit read with the refusals it found no row for, and the refusals no read could judge", async () => {
  const result = await run(
    scenario(true, refusedRead, rows()),
    [refused, seen(rowOf("read"))],
    [refused, seen()],
  );
  expect(result.candidate.result.auditReads).toEqual([
    { step: "rows", missing: [] },
  ]);
  expect(result.rewrite.result.auditReads).toEqual([
    {
      step: "rows",
      missing: [{ step: "refuse", actor: "credential", profile: "m63-a" }],
    },
  ]);
  expect(result.rewrite.result.unjudgedRefusals).toBeUndefined();
  // A read filtered to another Profile cannot judge it: the stamp is reported unjudged, not missing.
  const other = await run(
    scenario(true, refusedRead, {
      ...rows(),
      input: { kind: "auth-rejections", profile: "m63-z" },
    }),
    [refused, seen()],
    [refused, seen()],
  );
  expect(other.rewrite.result.auditReads).toEqual([
    { step: "rows", missing: [] },
  ]);
  expect(other.rewrite.result.unjudgedRefusals).toEqual([
    { step: "refuse", actor: "credential", profile: "m63-a" },
  ]);
});

it("runner: a Scenario without the header carries neither record", async () => {
  const result = await run(
    scenario(false, refusedRead, rows()),
    [refused, seen()],
    [refused, seen()],
  );
  expect(result.rewrite.result.auditReads).toBeUndefined();
  expect(result.rewrite.result.unjudgedRefusals).toBeUndefined();
});

it("runner: which expectations are deferred in an audit read: row literals, row counts and `seqOffset` ones, and nothing else", () => {
  const entry = (path: string, bindings?: unknown[]) =>
    ({ path, value: "x", ...(bindings && { bindings }) }) as never;
  const count = (path: string) => ({ path, arrayLength: 1 }) as never;
  const relation = [{ valuePath: "", step: "a", path: "/rows/0/action" }];
  for (const path of ["/rows/0/action", "/rows/3/detail", "/operations"])
    expect(defersPosition("outcome", "rewrite", entry(path), true), path).toBe(
      true,
    );
  expect(defersPosition("outcome", "rewrite", count("/rows"), true)).toBe(true);
  // Not an audit read, not the rewrite, no header, or a relation to another step: held.
  expect(defersPosition("outcome", "rewrite", entry("/rows/0/action"))).toBe(
    false,
  );
  expect(defersPosition("outcome", "rewrite", count("/rows"))).toBe(false);
  expect(
    defersPosition("outcome", "candidate", entry("/rows/0/action"), true),
  ).toBe(false);
  expect(
    defersPosition(undefined, "rewrite", entry("/rows/0/action"), true),
  ).toBe(false);
  expect(
    defersPosition(
      "outcome",
      "rewrite",
      entry("/rows/0/action", relation),
      true,
    ),
  ).toBe(false);
  // Leaves of an audit read that are not rows stay checked.
  for (const path of ["/status", "/body/title", "/rowsX", "/covered"])
    expect(defersPosition("outcome", "rewrite", entry(path), true), path).toBe(
      false,
    );
  expect(defersPosition("outcome", "rewrite", count("/body/items"), true)).toBe(
    false,
  );
});

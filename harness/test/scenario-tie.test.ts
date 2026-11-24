import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  type OracleBuild,
  runOracle,
  type ScenarioDriver,
} from "../src/index.ts";
import type { ScenarioStep } from "../src/scenario.ts";
import { JsonPointer } from "../src/scenario-pointer.ts";
import { tieDifferences } from "../src/scenario-runner.ts";
import {
  clockSkewMs,
  instantGapMs,
  isClockSplit,
} from "../src/scenario-tie.ts";

/**
 * The clock-tie rule (unit C of the Oracle's method parity, P1 97d020c7; owner decision 2026-11-22 12:30): two instants of one response that a Scenario ties
 * may differ by 0 to 5 ms on either build, never with the tied one first, and every gap above 0 is recorded as a `clock-tie` `method` difference.
 */
type Json = Schema.Json;
const pointer = Schema.decodeUnknownSync(JsonPointer);
const PATH = "/body/updated_at";
const FROM = "/body/created_at";
const BASE = "2026-11-22T12:00:00.500Z";
const at = (ms: number) => new Date(Date.parse(BASE) + ms).toISOString();

const stepOf = (id = "tie", path = PATH, from = FROM) =>
  ({
    id,
    surface: "http",
    input: null,
    expect: [],
    equalsCapture: [{ path: pointer(path), from: pointer(from) }],
  }) as unknown as ScenarioStep;
const reply = (updated: unknown, added: unknown = BASE): Json =>
  ({
    body: { updated_at: updated, created_at: added },
  }) as Json;
const ties = (
  updated: unknown,
  step = stepOf(),
  observed: Json = reply(updated),
) => tieDifferences(step, observed);

it("pins the skew at 5 ms and takes a split as 0 to 5 ms with the tied instant never before its source", () => {
  expect(clockSkewMs).toBe(5);
  expect([-1, 0, 1, 4, 5, 6, 100].map((ms) => isClockSplit(ms))).toEqual([
    false,
    true,
    true,
    true,
    true,
    false,
    false,
  ]);
  expect(isClockSplit(undefined)).toBe(false);
  expect(instantGapMs(at(3), BASE)).toBe(3);
  expect(instantGapMs(at(-3), BASE)).toBe(-3);
  expect(instantGapMs(BASE, BASE)).toBe(0);
});

it("reads a gap only between two instants with milliseconds in UTC that exist", () => {
  const bad: [string, unknown, unknown][] = [
    ["no milliseconds", "2026-11-22T12:00:01Z", "2026-11-22T12:00:00Z"],
    [
      "an offset",
      "2026-11-22T12:00:00.501+00:00",
      "2026-11-22T12:00:00.500+00:00",
    ],
    ["lower case", "2026-11-22t12:00:00.501z", "2026-11-22t12:00:00.500z"],
    [
      "a date that does not exist",
      "2026-02-30T00:00:00.001Z",
      "2026-02-30T00:00:00.000Z",
    ],
    [
      "an expanded year",
      "+020000-01-01T00:00:00.001Z",
      "+020000-01-01T00:00:00.000Z",
    ],
    [
      "an hour that rolls the day",
      "2026-11-22T24:00:00.001Z",
      "2026-11-22T24:00:00.000Z",
    ],
    ["a number", 1, 0],
    ["null", null, null],
    ["a boolean", true, true],
    ["microseconds", "2026-11-22T12:00:00.5011Z", "2026-11-22T12:00:00.5001Z"],
    ["one of two", at(1), 5],
    ["the other of two", "x", BASE],
  ];
  for (const [name, updated, added] of bad)
    expect(instantGapMs(updated, added), name).toBeUndefined();
});

it("accepts a split on either build, records each gap above 0, and leaves no trace of an exact tie", () => {
  expect(ties(BASE)).toEqual({ failed: [], splits: [] });
  for (const ms of [1, 2, 5])
    expect(ties(at(ms)), String(ms)).toEqual({
      failed: [],
      splits: [{ step: "tie", path: PATH, from: FROM, gapMs: ms }],
    });
});

it("keeps a gap past the bound, one before the source, and any pair of other leaves exact", () => {
  for (const ms of [6, 7, 1000, -1, -5])
    expect(ties(at(ms)), String(ms)).toEqual({
      failed: [
        {
          path: PATH,
          expected: BASE,
          actual: { kind: "value", value: at(ms) },
        },
      ],
      splits: [],
    });
  // Two leaves that are not both instants: a difference of one is a difference, whatever the name.
  const other = (path: string, from: string, observed: Json) =>
    ties(undefined, stepOf("tie", path, from), observed);
  expect(
    other("/body/actor", "/body/first", { body: { actor: "a", first: "b" } }),
  ).toMatchObject({ failed: [{ path: "/body/actor" }], splits: [] });
  expect(
    other("/body/actor", "/body/first", { body: { actor: "a", first: "a" } }),
  ).toEqual({ failed: [], splits: [] });
  expect(
    other("/body/id", "/body/first", {
      body: { id: "2026-11-22T12:00:00.501Z", first: "x" },
    }),
  ).toMatchObject({ failed: [{ path: "/body/id" }] });
  expect(ties(1, stepOf(), reply(1, 0))).toMatchObject({
    failed: [{ path: PATH }],
  });
});

it("returns a binding failure when the source is missing or not a scalar", () => {
  const binding = { kind: "binding", step: "tie", fromStep: "tie", path: FROM };
  expect(ties(at(1), stepOf(), { body: { updated_at: at(1) } })).toEqual(
    binding,
  );
  expect(
    ties(at(1), stepOf(), {
      body: { updated_at: at(1), created_at: { x: 1 } },
    }),
  ).toEqual(binding);
});

// ---- the runner and the Oracle ----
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
const run = (ids: string[], candidate: Json[], rewrite: Json[]) =>
  runOracle(scenario(...ids), {
    candidate: build("candidate", ...shows(ids, ...candidate)),
    rewrite: build("rewrite", ...shows(ids, ...rewrite)),
  });
// A POST to a Profile's task list that captures `created_at` and ties `updated_at` to it is a tie the registry of volatile leaves knows; a last step binds
// each capture, as a capture needs a later binding.
const tiedStep = (id: string) => ({
  id,
  surface: "http",
  input: {
    kind: "request",
    method: "POST",
    segments: ["profiles", "m63-a", "tasks"],
    bearer: "owner",
    json: { title: "t" },
  },
  expect: [],
  capture: [FROM],
  equalsCapture: [{ path: PATH, from: FROM }],
});
const scenario = (...ids: string[]) => ({
  id: "tie-fixture",
  steps: [
    ...ids.map(tiedStep),
    {
      id: "use",
      surface: "http",
      input: null,
      expect: ids.map((id) => ({
        path: `/${id}`,
        value: null,
        bindings: [{ valuePath: "", step: id, path: FROM }],
      })),
    },
  ],
  normalize: [],
});
/** What each build shows for a Scenario of `ids`: the replies of its tied steps, then the captures read back by the last step. */
const shows = (ids: string[], ...replies: Json[]): Json[] => [
  ...replies,
  Object.fromEntries(ids.map((id) => [id, BASE])),
];
const counts = (clock: number) => ({
  "position-order": 0,
  "refusal-row": 0,
  "clock-tie": clock,
});
const gaps = (candidate: number, rewrite: number) => ({
  candidate: { kind: "value", value: { from: FROM, gapMs: candidate } },
  rewrite: { kind: "value", value: { from: FROM, gapMs: rewrite } },
});

it("runner: a run records the splits it accepted, with the step, the two pointers and the gap", async () => {
  const result = await run(
    ["a", "b", "c"],
    [reply(BASE), reply(at(2)), reply(at(5))],
    [reply(BASE), reply(BASE), reply(BASE)],
  );
  expect(result.candidate.result.kind).toBe("passed");
  expect(result.candidate.result.clockTies).toEqual([
    { step: "b", path: PATH, from: FROM, gapMs: 2 },
    { step: "c", path: PATH, from: FROM, gapMs: 5 },
  ]);
  // A run that split nothing carries no field at all.
  expect(result.rewrite.result.clockTies).toBeUndefined();
});

it("oracle: both builds' gaps go in one `clock-tie` record, never `different`, counted by class", async () => {
  const result = await run(["a"], [reply(at(1))], [reply(BASE)]);
  expect(result.kind).toBe("matched");
  expect(result.methodCounts).toEqual(counts(1));
  const record = result.differences.find(({ kind }) => kind === "method");
  expect(record).toEqual({
    step: "a",
    path: PATH,
    kind: "method",
    class: "clock-tie",
    ...gaps(1, 0),
  });
});

it("oracle: a split on the rewrite alone is a record too, and a split on both is one record with both gaps", async () => {
  const rewriteOnly = await run(["a"], [reply(BASE)], [reply(at(3))]);
  expect(rewriteOnly.kind).toBe("matched");
  expect(rewriteOnly.methodCounts).toEqual(counts(1));
  expect(
    rewriteOnly.differences.filter(({ kind }) => kind === "method"),
  ).toEqual([
    {
      step: "a",
      path: PATH,
      kind: "method",
      class: "clock-tie",
      ...gaps(0, 3),
    },
  ]);
  const both = await run(
    ["a", "b"],
    [reply(at(1)), reply(BASE)],
    [reply(at(4)), reply(at(2))],
  );
  expect(both.kind).toBe("matched");
  expect(both.methodCounts).toEqual(counts(2));
  expect(both.differences.filter(({ kind }) => kind === "method")).toEqual([
    {
      step: "a",
      path: PATH,
      kind: "method",
      class: "clock-tie",
      ...gaps(1, 4),
    },
    {
      step: "b",
      path: PATH,
      kind: "method",
      class: "clock-tie",
      ...gaps(0, 2),
    },
  ]);
});

it("oracle: an exact tie on both builds leaves no record", async () => {
  const result = await run(["a"], [reply(BASE)], [reply(BASE)]);
  expect(result.kind).toBe("matched");
  expect(result.methodCounts).toEqual(counts(0));
  expect(result.differences).toEqual([]);
});

it("oracle: a gap past the bound on either build fails that build's step, and the result is incomplete", async () => {
  const late = await run(["a"], [reply(at(6))], [reply(BASE)]);
  expect(late.kind).toBe("incomplete");
  expect(late.candidate.result.kind).toBe("failed");
  expect(late.rewrite.result.kind).toBe("passed");
  const early = await run(["a"], [reply(BASE)], [reply(at(-1))]);
  expect(early.kind).toBe("incomplete");
  expect(early.rewrite.result.kind).toBe("failed");
  // An incomplete run reports no clock-tie record, even when the failed build accepted a split before the step that failed.
  const after = await run(
    ["a", "b"],
    [reply(at(3)), reply(at(6))],
    [reply(BASE), reply(BASE)],
  );
  expect(after.kind).toBe("incomplete");
  expect(after.candidate.result.clockTies).toEqual([
    { step: "a", path: PATH, from: FROM, gapMs: 3 },
  ]);
  expect(after.methodCounts).toEqual(counts(0));
  expect(late.methodCounts).toEqual(counts(0));
});

it("states the census of the ties the 31 Scenarios make: 269 ties, 248 between two `_at` leaves and 21 between other leaves, which stay exact by type", () => {
  const directory = new URL("../scenarios/", import.meta.url);
  const shapes = new Map<string, number>();
  let ties269 = 0;
  for (const name of readdirSync(directory).filter((each) =>
    each.endsWith(".json"),
  ))
    for (const step of JSON.parse(
      readFileSync(new URL(name, directory), "utf8"),
    ).steps as {
      equalsCapture?: { path: string; from: string }[];
    }[])
      for (const { path, from } of step.equalsCapture ?? []) {
        ties269 += 1;
        const leaf = (pointerText: string) =>
          pointerText.split("/").at(-1) ?? "";
        const key = `${leaf(path)} from ${leaf(from)}`;
        shapes.set(key, (shapes.get(key) ?? 0) + 1);
      }
  const instants = [...shapes].filter(([key]) =>
    key.split(" from ").every((leaf) => leaf.endsWith("_at")),
  );
  const others = [...shapes].filter(
    ([key]) => !instants.some(([each]) => each === key),
  );
  expect(ties269).toBe(269);
  expect(instants.reduce((n, [, count]) => n + count, 0)).toBe(248);
  expect(others.reduce((n, [, count]) => n + count, 0)).toBe(21);
  expect(
    Object.fromEntries(others.sort(([a], [b]) => a.localeCompare(b))),
  ).toEqual({
    "actor from actor": 15,
    "day from today": 1,
    "generation from generation": 1,
    "id from id": 2,
    "id from task_id": 1,
    "series_id from series_id": 1,
  });
  expect(shapes.get("updated_at from created_at")).toBe(142);
});

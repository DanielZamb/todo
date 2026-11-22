import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import {
  decodeScenario,
  type OracleBuild,
  runOracle,
  runScenario,
  ScenarioValidationError,
} from "../src/index.ts";
import { byteSources } from "../src/scenario-bytes.ts";

type Json = Schema.Json;
type Part = string | { step: string; path: string } | Json;

const post = {
  kind: "request",
  method: "POST",
  segments: ["profiles", "p", "tasks"],
};
const idPath = "/body/id";
const make = (id: string, capture: readonly string[] = [idPath]) => ({
  id,
  surface: "http",
  input: post,
  expect: [],
  capture,
});
const key = (step: string) => ({ step, path: idPath });
const rank = (step: string, among: readonly string[]) => ({
  rank: key(step),
  among: among.map(key),
});
const read = (...bytes: Part[]) => ({
  id: "read",
  surface: "http",
  input: { kind: "request", method: "GET", segments: ["x"] },
  expect: [{ path: "/text", bytes }],
});
const document = (steps: readonly object[], id = "sorted-bytes") => ({
  id,
  steps,
  normalize: [],
});

// Two items whose observed text follows the ids' code-unit order.
const items = (keys: readonly [string, string]) => ({
  sorted: [
    { key: key(keys[0]), parts: ["first:", key("a"), ";"] },
    { key: key(keys[1]), parts: ["second:", key("b"), ";"] },
  ],
});
const twoIds = (a: string, b: string) => [
  { body: { id: a } },
  { body: { id: b } },
];

async function run(doc: object, observations: readonly Json[]) {
  let next = 0;
  return runScenario(doc, {
    withSession: async (use) => use(undefined),
    drivers: {
      http: async () => {
        const observed = observations[next++];
        if (observed === undefined) throw new Error("observation missing");
        return observed;
      },
    },
  });
}
const failure = (result: Awaited<ReturnType<typeof run>>) =>
  result.kind === "failed" ? result.failure : undefined;

it("orders sorted items by their bound keys' code units and resolves every nested binding", async () => {
  const doc = document([make("a"), make("b"), read(items(["a", "b"]))]);
  const [first, second] = twoIds("id-1", "id-2");
  const ordered = await run(doc, [
    first as Json,
    second as Json,
    { text: "first:id-1;second:id-2;" },
  ]);
  expect(ordered.kind).toBe("passed");
  const reversed = await run(doc, [
    twoIds("id-2", "id-1")[0] as Json,
    twoIds("id-2", "id-1")[1] as Json,
    { text: "second:id-1;first:id-2;" },
  ]);
  expect(reversed.kind).toBe("passed");
  expect(failure(reversed)).toBeUndefined();
});

it("compares code units, not locale order", async () => {
  const doc = document([make("a"), make("b"), read(items(["a", "b"]))]);
  const result = await run(doc, [
    { body: { id: "a" } },
    { body: { id: "B" } },
    { text: "second:B;first:a;" },
  ]);
  expect(result.kind).toBe("passed");
});

it("fails an assertion when the keys are swapped against the observed order", async () => {
  const doc = document([make("a"), make("b"), read(items(["b", "a"]))]);
  const result = await run(doc, [
    ...twoIds("id-1", "id-2"),
    { text: "first:id-1;second:id-2;" },
  ]);
  expect(failure(result)).toMatchObject({ kind: "assertion", step: "read" });
});

it("reports a missing key at its capture, and a non-string or an equal key at the sorted block, as binding failures", async () => {
  const doc = document([make("a"), make("b"), read(items(["a", "b"]))]);
  const equal: Json[] = [
    { body: { id: "same" } },
    { body: { id: "same" } },
    { text: "" },
  ];
  const missing: Json[] = [
    { body: {} },
    { body: { id: "id-2" } },
    { text: "" },
  ];
  for (const [observations, step] of [
    [missing, "a"],
    [equal, "read"],
  ] as const) {
    const result = await run(doc, observations);
    expect(failure(result)).toMatchObject({ kind: "binding", step });
  }
  // A sequence capture accepts a number, which cannot order as code units.
  const seq = "/body/operation_position/seq";
  const numeric = document([
    make("a", [seq]),
    make("b", [seq]),
    read({
      sorted: [
        { key: { step: "a", path: seq }, parts: ["x"] },
        { key: { step: "b", path: seq }, parts: ["y"] },
      ],
    }),
  ]);
  const result = await run(numeric, [
    { body: { operation_position: { seq: 3 } } },
    { body: { operation_position: { seq: 4 } } },
    { text: "xy" },
  ]);
  expect(failure(result)).toMatchObject({ kind: "binding", step: "read" });
});

const among = ["a", "b"] as const;
const nodes = (keys: readonly [string, string]) => ({
  sorted: [
    {
      key: key(keys[0]),
      parts: ["n", rank(keys[0], among), " ", "A", "\n"],
    },
    {
      key: key(keys[1]),
      parts: ["n", rank(keys[1], among), " ", "B", "\n"],
    },
  ],
});
const edge = ["n", rank("a", among), " --> n", rank("b", among), "\n"];

it("ranks a key among an explicit key set inside and outside the sorted block", async () => {
  const doc = document([
    make("a"),
    make("b"),
    read(nodes(["a", "b"]), ...edge),
  ]);
  const ascending = await run(doc, [
    ...twoIds("id-1", "id-2"),
    { text: "n0 A\nn1 B\nn0 --> n1\n" },
  ]);
  expect(ascending.kind).toBe("passed");
  const descending = await run(doc, [
    ...twoIds("id-2", "id-1"),
    { text: "n0 B\nn1 A\nn1 --> n0\n" },
  ]);
  expect(descending.kind).toBe("passed");
  const wrong = await run(doc, [
    ...twoIds("id-2", "id-1"),
    { text: "n0 B\nn1 A\nn0 --> n1\n" },
  ]);
  expect(failure(wrong)).toMatchObject({ kind: "assertion", step: "read" });
});

it("lists every key, rank key and nested binding once as an Oracle source", () => {
  const sources = (...bytes: Part[]) => {
    const doc = decodeScenario(
      document([make("a"), make("b"), read(...bytes)]),
    );
    const parts = doc.steps[2]?.expect[0];
    return parts && "bytes" in parts ? byteSources(parts.bytes) : [];
  };
  expect(sources(nodes(["a", "b"]), ...edge)).toEqual([key("a"), key("b")]);
  // Keys that nothing else mentions still count as sources.
  expect(
    sources({
      sorted: [
        { key: key("b"), parts: ["y"] },
        { key: key("a"), parts: ["x"] },
      ],
    }),
  ).toEqual([key("b"), key("a")]);
  expect(sources("plain", key("a"), key("a"))).toEqual([key("a")]);
});

const rejects = (doc: object, message: string) =>
  expect(() => decodeScenario(doc)).toThrow(
    expect.objectContaining({
      name: ScenarioValidationError.name,
      message: expect.stringContaining(message),
    }),
  );

it("rejects a repeated sorted key, a repeated rank key and a rank outside its set when the Scenario loads", () => {
  const steps = (...bytes: Part[]) => [make("a"), make("b"), read(...bytes)];
  rejects(
    document(steps(items(["a", "a"]))),
    'sorted key "a:/body/id" repeats a key',
  );
  rejects(
    document(steps(rank("a", ["a", "b", "a"]))),
    'rank set "a:/body/id" repeats a key',
  );
  rejects(
    document(steps(rank("a", ["b"]))),
    'rank key "a:/body/id" is not among its key set',
  );
});

it("rejects a key bound at a later step, an uncaptured key and a plain later binding", () => {
  const withKey = (keyStep: string, steps: readonly object[]) =>
    document([
      ...steps,
      read({ sorted: [{ key: key(keyStep), parts: ["x"] }] }),
    ]);
  rejects(
    document([
      read({ sorted: [{ key: key("later"), parts: ["x"] }] }),
      make("later"),
    ]),
    'sorted key "later:/body/id" binds to "later", which must be an earlier step',
  );
  rejects(
    withKey("a", [make("a", [])]),
    'sorted key "a:/body/id" must be captured at its earlier step',
  );
  rejects(
    document([read("x", key("later")), make("later")]),
    'binds to "later", which must be an earlier step',
  );
});

it("lets the Oracle compare id-ordered text between builds whose ids sort differently", async () => {
  const doc = document([make("a"), make("b"), read(items(["a", "b"]))]);
  const build = (
    source: string,
    observations: readonly Json[],
  ): OracleBuild<{ next: number }> => ({
    identity: { kind: "fixture", source },
    withSession: async (use) => use({ next: 0 }),
    drivers: {
      http: async ({ session }) => {
        const observed = observations[session.next++];
        if (observed === undefined) throw new Error("observation missing");
        return observed;
      },
    },
  });
  const result = await runOracle(doc, {
    candidate: build("candidate", [
      ...twoIds("id-1", "id-2"),
      { text: "first:id-1;second:id-2;" },
    ] as Json[]),
    rewrite: build("rewrite", [
      ...twoIds("id-9", "id-5"),
      { text: "second:id-5;first:id-9;" },
    ] as Json[]),
  });
  expect(result.kind).toBe("matched");
  expect(
    result.differences.map(({ step, path, kind }) => [step, path, kind]),
  ).toEqual([
    ["a", "/body/id", "capture"],
    ["b", "/body/id", "capture"],
    ["read", "/text", "bytes"],
  ]);
});

import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import {
  expectedMatches,
  isLookupKind,
  judge,
  lookupPrefix,
  lookupStep,
} from "../src/lookup-steps.ts";
import { m63Driver } from "../src/m63-driver.ts";

const signal = new AbortController().signal;
const ids = {
  a1: "1aaaaaaa-0000-4000-8000-000000000001",
  a2: "2aaaaaaa-0000-4000-8000-000000000002",
  a3: "1aaaaaab-0000-4000-8000-000000000003",
  b1: "1bbbbbbb-0000-4000-8000-000000000004",
  b3: "3bbbbbbb-0000-4000-8000-000000000005",
  c1: "1ccccccc-0000-4000-8000-000000000006",
  c2: "2ccccccc-0000-4000-8000-000000000007",
};
const entry = (
  profile: string,
  id: string,
  title: string,
  project: string | null = null,
  state: "open" | "done" | "cancelled" | "deleted" = "open",
) => ({ profile, profile_id: profile, id, title, project, state });
const world = [
  entry("m65-c", ids.c1, "c one"),
  entry("m65-a", ids.a1, "a one", "m65-project"),
  entry("m65-a", ids.a2, "a two"),
  entry("m65-a", ids.a3, "a three, deleted", null, "deleted"),
  entry("m65-b", ids.b1, "b one, done", null, "done"),
  entry("m65-b", ids.b3, "b three"),
  entry("m65-c", ids.c2, "c two"),
];
const match = (
  profile: string,
  id: string,
  title: string,
  project: string | null = null,
) => ({ profile: { id: profile, name: profile }, task_id: id, title, project });
const aOne = match("m65-a", ids.a1, "a one", "m65-project");
const bOne = match("m65-b", ids.b1, "b one, done");
const cOne = match("m65-c", ids.c1, "c one");
const step = (change: Record<string, unknown> = {}) => ({
  kind: "m65-lookup-model" as const,
  bearer: "owner",
  prefix: { literal: "1" },
  world,
  visible: "all" as const,
  ...change,
});
const decoded = (change: Record<string, unknown> = {}) => step(change) as never;

it("recognizes exactly the one lookup step kind", () => {
  expect(isLookupKind("m65-lookup-model")).toBe(true);
  for (const kind of ["m65-lookup", "m65-lookup-models", "request", undefined])
    expect(isLookupKind(kind)).toBe(false);
});

it("expects, from the declared world alone, the live Tasks that start with the prefix, by Profile name, Profile id, then Task id", () => {
  // The deleted Task of m65-a (also a 1) is absent; the done one of m65-b is present.
  expect(expectedMatches(decoded())).toEqual([aOne, bOne, cOne]);
  expect(expectedMatches(decoded({ prefix: { literal: "2" } }))).toEqual([
    match("m65-a", ids.a2, "a two"),
    match("m65-c", ids.c2, "c two"),
  ]);
  expect(expectedMatches(decoded({ prefix: { literal: "9" } }))).toEqual([]);
  // The prefix is matched without regard to case.
  expect(expectedMatches(decoded({ prefix: { literal: "1AAAAAAA" } }))).toEqual(
    [aOne],
  );
  // A cancelled Task is as present as a done one; only a deleted one is absent.
  const cancelled = world.map((each) =>
    each.id === ids.c1 ? { ...each, state: "cancelled" as const } : each,
  );
  expect(expectedMatches(decoded({ world: cancelled }))).toEqual([
    aOne,
    bOne,
    cOne,
  ]);
});

it("orders Profiles by raw code units, not by locale, then by id, then by Task id", () => {
  const mixed = [
    entry("a", "1aaaaaaa-0000-4000-8000-0000000000a1", "lower a"),
    entry("B", "1bbbbbbb-0000-4000-8000-0000000000b1", "upper B"),
    entry("é", "1eeeeeee-0000-4000-8000-0000000000e1", "accented"),
  ];
  expect(
    expectedMatches(decoded({ world: mixed })).map((each) => each.profile.name),
  ).toEqual(["B", "a", "é"]);
  // The same Profile name twice: ordered by Profile id.
  const twins = [
    {
      ...entry("same", "1aaaaaaa-0000-4000-8000-0000000000a1", "x"),
      profile_id: "2",
    },
    {
      ...entry("same", "1bbbbbbb-0000-4000-8000-0000000000b1", "y"),
      profile_id: "1",
    },
  ];
  expect(
    expectedMatches(decoded({ world: twins })).map((each) => each.profile.id),
  ).toEqual(["1", "2"]);
  // The same Profile: ordered by Task id.
  const tasks = [
    entry("p", "1bbbbbbb-0000-4000-8000-0000000000b1", "later"),
    entry("p", "1aaaaaaa-0000-4000-8000-0000000000a1", "earlier"),
  ];
  expect(
    expectedMatches(decoded({ world: tasks })).map((each) => each.title),
  ).toEqual(["earlier", "later"]);
});

it("shows a caller only the Profiles it is declared to see", () => {
  expect(expectedMatches(decoded({ visible: ["m65-a"] }))).toEqual([aOne]);
  expect(expectedMatches(decoded({ visible: ["m65-b", "m65-c"] }))).toEqual([
    bOne,
    cOne,
  ]);
  expect(expectedMatches(decoded({ visible: ["m65-z"] }))).toEqual([]);
});

it("derives the prefix from an echoed id, in either case, or from the first character two Profiles share", () => {
  const from = (extra: Record<string, unknown>) =>
    lookupPrefix(decoded({ prefix: { from: ids.b3, ...extra } }));
  expect(from({ length: 1 })).toBe("3");
  expect(from({ length: 9 })).toBe("3bbbbbbb-");
  expect(from({ length: 36 })).toBe(ids.b3);
  expect(from({ length: 8, upper: true })).toBe("3BBBBBBB");
  expect(from({ length: 8, upper: false })).toBe("3bbbbbbb");
  // 1 is shared by all three Profiles, 2 by two; the smallest shared character wins.
  expect(lookupPrefix(decoded({ prefix: { shared: "profiles" } }))).toBe("1");
  expect(
    lookupPrefix(decoded({ prefix: { shared: "profiles", upper: true } })),
  ).toBe("1");
  // The character is read from the whole world, not from what the caller may see:
  // a scoped caller asks for a shared character and is shown only its own matches.
  expect(
    lookupPrefix(
      decoded({ prefix: { shared: "profiles" }, visible: ["m65-a"] }),
    ),
  ).toBe("1");
  expect(
    lookupPrefix(
      decoded({ prefix: { shared: "profiles" }, visible: ["m65-a", "m65-c"] }),
    ),
  ).toBe("1");
  expect(
    expectedMatches(
      decoded({ prefix: { shared: "profiles" }, visible: ["m65-a"] }),
    ),
  ).toEqual([aOne]);
  const lonely = [
    entry("m65-a", ids.a1, "a"),
    entry("m65-b", ids.b3, "b"),
    entry("m65-c", ids.c2, "c"),
  ];
  expect(() =>
    lookupPrefix(decoded({ prefix: { shared: "profiles" }, world: lonely })),
  ).toThrow("shared by Tasks of two Profiles");
  // Two Tasks of one Profile sharing a character is not a shared one.
  const samePlace = [
    entry("m65-a", ids.a1, "a"),
    entry("m65-a", ids.a3, "a"),
    entry("m65-b", ids.b3, "b"),
  ];
  expect(() =>
    lookupPrefix(decoded({ prefix: { shared: "profiles" }, world: samePlace })),
  ).toThrow("shared by Tasks of two Profiles");
  // A deleted Task shares nothing.
  const deletedShare = [
    entry("m65-a", ids.a1, "a"),
    entry("m65-b", ids.b1, "b", null, "deleted"),
  ];
  expect(() =>
    lookupPrefix(
      decoded({ prefix: { shared: "profiles" }, world: deletedShare }),
    ),
  ).toThrow("shared by Tasks of two Profiles");
});

const good = [aOne, bOne, cOne];
const verdict = (reply: unknown, status = 200, change = {}) =>
  judge(decoded(change), status, reply);
const allTrue = {
  status: 200,
  array: true,
  shapeKeys: true,
  orderedByNameIdTask: true,
  equalsModel: true,
  atLeastTwoProfiles: true,
};

it("gives the same booleans for the one right answer, and a different one for each way it can be wrong", () => {
  expect(verdict(good)).toEqual(allTrue);
  // A wrong order: the reply is out of order and differs from the model.
  expect(verdict([bOne, aOne, cOne])).toEqual({
    ...allTrue,
    orderedByNameIdTask: false,
    equalsModel: false,
  });
  // The same Profile, Task ids the wrong way round.
  const flipped = [
    match("m65-a", ids.a2, "a two"),
    match("m65-a", ids.a1, "a one", "m65-project"),
  ];
  expect(
    verdict(flipped, 200, { prefix: { literal: "" }, visible: ["m65-a"] })
      .orderedByNameIdTask,
  ).toBe(false);
  // An extra match, the deleted Task.
  const extra = match("m65-a", ids.a3, "a three, deleted");
  expect(verdict([aOne, extra, bOne, cOne])).toEqual({
    ...allTrue,
    equalsModel: false,
  });
  // A missing match.
  expect(verdict([aOne, cOne])).toEqual({ ...allTrue, equalsModel: false });
  expect(verdict([])).toEqual({ ...allTrue, equalsModel: false });
  // A wrong key set: an extra key, a missing one, a wrong Profile key.
  const withExtra = { ...aOne, extra: true };
  expect(verdict([withExtra, bOne, cOne])).toEqual({
    ...allTrue,
    shapeKeys: false,
    orderedByNameIdTask: false,
    equalsModel: false,
  });
  const { project: _drop, ...withoutProject } = aOne;
  expect(verdict([withoutProject, bOne, cOne]).shapeKeys).toBe(false);
  expect(
    verdict([
      { ...aOne, profile: { id: "m65-a", name: "m65-a", x: 1 } },
      bOne,
      cOne,
    ]).shapeKeys,
  ).toBe(false);
  // Not an array, and a refusal.
  expect(verdict({ not: "an array" })).toMatchObject({
    array: false,
    shapeKeys: false,
    equalsModel: false,
  });
  expect(verdict({ _tag: "Unauthorized" }, 401)).toMatchObject({
    status: 401,
    array: false,
    equalsModel: false,
  });
});

it("says two Profiles only when the model's matches span two, whatever the world holds", () => {
  // Prefix 3: one Profile only.
  expect(
    verdict([match("m65-b", ids.b3, "b three")], 200, {
      prefix: { literal: "3" },
    }).atLeastTwoProfiles,
  ).toBe(false);
  // A world with a single Profile and several matches.
  const single = [
    entry("m65-a", ids.a1, "a one", "m65-project"),
    entry("m65-a", ids.a3, "a three"),
    entry("m65-a", ids.a2, "a two"),
  ];
  const reply = [aOne, match("m65-a", ids.a3, "a three")];
  const judged = verdict(reply, 200, { world: single });
  expect(judged.equalsModel).toBe(true);
  expect(judged.atLeastTwoProfiles).toBe(false);
  // The Profiles the caller cannot see do not count.
  expect(verdict([aOne], 200, { visible: ["m65-a"] }).atLeastTwoProfiles).toBe(
    false,
  );
  // A deleted Task's Profile does not count.
  const onlyDeleted = [
    entry("m65-a", ids.a1, "a one"),
    entry("m65-b", ids.b1, "b", null, "deleted"),
  ];
  expect(
    verdict([match("m65-a", ids.a1, "a one")], 200, { world: onlyDeleted })
      .atLeastTwoProfiles,
  ).toBe(false);
});

const credentials = new Map([
  ["owner", "TOKEN-owner"],
  ["reader", "TOKEN-reader"],
]);
function fake(reply: unknown, status = 200) {
  const calls: {
    path: string;
    method?: string;
    authorization: string | null;
  }[] = [];
  const session = {
    async request(
      path: string,
      options?: { method?: string; headers?: HeadersInit },
    ) {
      calls.push({
        path,
        ...(options?.method !== undefined && { method: options.method }),
        authorization: new Headers(options?.headers).get("authorization"),
      });
      return new Response(
        typeof reply === "string" ? reply : JSON.stringify(reply),
        {
          status,
          headers: { "content-type": "application/json" },
        },
      );
    },
  };
  return { calls, session: session as never };
}

it("sends the lookup as the named caller, records the raw reply as evidence, and returns only the booleans", async () => {
  const { calls, session } = fake(good);
  const evidence: Schema.Json[] = [];
  const out = await lookupStep(
    {
      session,
      credentials,
      signal,
      recordEvidence: (raw) => evidence.push(raw),
    },
    step({ prefix: { from: ids.b1, length: 8, upper: true } }),
  );
  expect(out).toEqual({
    ...allTrue,
    atLeastTwoProfiles: false,
    equalsModel: false,
  });
  expect(calls).toEqual([
    {
      path: "/tasks/lookup?prefix=1BBBBBBB",
      method: "GET",
      authorization: "Bearer TOKEN-owner",
    },
  ]);
  expect(evidence).toEqual([
    { kind: "m65-lookup-reply", prefix: "1BBBBBBB", status: 200, body: good },
  ]);
  // The booleans carry no count and no id: nothing a build allocates.
  expect(Object.keys(out).sort()).toEqual([
    "array",
    "atLeastTwoProfiles",
    "equalsModel",
    "orderedByNameIdTask",
    "shapeKeys",
    "status",
  ]);
  // A literal prefix is percent-encoded.
  const encoded = fake([]);
  await lookupStep(
    { session: encoded.session, credentials, signal },
    step({ prefix: { literal: "a b%é" } }),
  );
  expect(encoded.calls[0]?.path).toBe("/tasks/lookup?prefix=a%20b%25%C3%A9");
  // A reply that is not JSON is recorded as text and judged not an array.
  const text = fake("not json", 502);
  const evidenceText: Schema.Json[] = [];
  expect(
    await lookupStep(
      {
        session: text.session,
        credentials,
        signal,
        recordEvidence: (raw) => evidenceText.push(raw),
      },
      step(),
    ),
  ).toMatchObject({ status: 502, array: false, equalsModel: false });
  expect(evidenceText[0]).toMatchObject({ status: 502, body: "not json" });
});

it("refuses an unknown caller, a malformed step and a world that names an id wrongly, before it sends anything", async () => {
  const { calls, session } = fake(good);
  const run = (input: unknown) =>
    lookupStep({ session, credentials, signal }, input);
  await expect(run(step({ bearer: "writer" }))).rejects.toThrow(
    'Unknown credential alias "writer"',
  );
  for (const bad of [
    step({ extra: true }),
    step({ kind: "m65-lookup" }),
    step({ bearer: "" }),
    step({ visible: [] as never, world: [] }),
    step({ prefix: { from: ids.a1, length: 0 } }),
    step({ prefix: { from: ids.a1, length: 37 } }),
    step({ prefix: { from: ids.a1.toUpperCase(), length: 8 } }),
    step({ prefix: { shared: "everyone" } }),
    step({ prefix: { literal: "1", from: ids.a1, length: 1 } }),
    step({ world: [entry("m65-a", ids.a1.toUpperCase(), "x")] }),
    step({ world: [{ ...entry("m65-a", ids.a1, "x"), state: "gone" }] }),
    step({ world: [{ ...entry("m65-a", ids.a1, "x"), extra: 1 }] }),
    step({ world: [{ ...entry("m65-a", ids.a1, "x"), project: 3 }] }),
    null,
    "m65-lookup-model",
  ])
    await expect(run(bad)).rejects.toThrow();
  expect(calls).toEqual([]);
});

it("runs through the M6-3 driver with the session's own credentials, and an unknown kind does not", async () => {
  const { calls, session } = fake(good);
  const driven = {
    ...(session as object),
    m63: { root: "/x", snapshots: "/x/snapshots", credentials },
  } as never;
  const run = (input: unknown) =>
    m63Driver()({ session: driven, input: input as never, signal });
  expect(await run(step())).toEqual(allTrue);
  expect(calls[0]?.authorization).toBe("Bearer TOKEN-owner");
  await expect(run({ ...step(), kind: "m65-lookup-models" })).rejects.toThrow();
});

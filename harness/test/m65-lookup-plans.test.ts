import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { m63Normalization } from "../src/oracle-m63.ts";
import { m63Plan, matchesM63Step } from "../src/oracle-m63-steps.ts";
import { m65LookupPlans } from "../src/oracle-m65-lookup-plans.ts";
import type { ScenarioStep } from "../src/scenario.ts";
import { JsonPointer } from "../src/scenario-pointer.ts";

const pointer = Schema.decodeUnknownSync(JsonPointer);
type Plan = (typeof m65LookupPlans)[number];

/** The step as its author writes it: the plan's own fields and pins, a null where an earlier reply fills. */
function stepOf(plan: Plan, change: Record<string, unknown> = {}) {
  const bindings = (plan.segments ?? []).flatMap((segment, index) =>
    segment === null
      ? [
          {
            inputPath: pointer(`/segments/${index}`),
            step: "earlier",
            path: pointer("/body/id"),
          },
        ]
      : [],
  );
  return {
    id: plan.id,
    surface: "http",
    input: {
      kind: plan.kind,
      ...(plan.method && { method: plan.method }),
      ...(plan.segments && { segments: plan.segments }),
      ...(plan.bearer && { bearer: plan.bearer }),
      ...plan.pins,
      ...change,
    },
    expect: [],
    ...(bindings.length > 0 && { bindings }),
  } as unknown as ScenarioStep;
}
const plan = (id: string) => {
  const found = m65LookupPlans.find((each) => each.id === id);
  if (!found) throw new Error(id);
  return found;
};
const bound = (inputPath: string) => ({
  inputPath: pointer(inputPath),
  step: "earlier",
  path: pointer("/body/id"),
});

it("plans every step of http-m65-lookup once, in the shared registry, and each matches the step as authored", () => {
  expect(m65LookupPlans).toHaveLength(81);
  expect(new Set(m65LookupPlans.map(({ id }) => id)).size).toBe(81);
  expect(m65LookupPlans.every(({ id }) => id.startsWith("lk-"))).toBe(true);
  for (const each of m65LookupPlans) {
    expect(m63Plan(each.id)).toBe(each);
    expect(matchesM63Step(stepOf(each))).toBe(true);
  }
  const kinds: Record<string, number> = {};
  for (const { kind } of m65LookupPlans) kinds[kind] = (kinds[kind] ?? 0) + 1;
  expect(kinds).toEqual({
    request: 66,
    probe: 6,
    "m65-lookup-model": 7,
    "auth-window": 1,
    "auth-rejections": 1,
  });
});

it("refuses a lookup step whose pinned path, headers, query or body is not the planned one", () => {
  const grammar = plan("lk-bad-non-hex");
  expect(grammar.pins).toEqual({ path: "/tasks/lookup?prefix=g" });
  expect(
    matchesM63Step(stepOf(grammar, { path: "/tasks/lookup?prefix=a" })),
  ).toBe(false);
  expect(matchesM63Step(stepOf(grammar, { path: undefined }))).toBe(false);
  // The raw bearer of the credential arms is part of the plan.
  const malformed = plan("lk-cred-malformed");
  expect(
    matchesM63Step(
      stepOf(malformed, { headers: { authorization: "Bearer other" } }),
    ),
  ).toBe(false);
  expect(matchesM63Step(stepOf(malformed, { bearer: "owner" }))).toBe(false);
  // A full-id lookup: the one query key is a slot, filled only by a binding at that key.
  const full = plan("lk-full-a00-owner");
  expect(full.pins).toEqual({ query: { prefix: null } });
  const filled = {
    ...stepOf(full),
    bindings: [bound("/query/prefix")],
  } as ScenarioStep;
  expect(matchesM63Step(filled)).toBe(true);
  for (const wrong of [
    { query: { prefix: "1" } },
    { query: { prefix: null, limit: "1" } },
    { query: {} },
  ])
    expect(matchesM63Step(stepOf(full, wrong))).toBe(false);
  // A binding over the whole query, or over another part of the step, is refused.
  for (const reach of ["/query", "/query/limit"])
    expect(
      matchesM63Step({
        ...stepOf(full),
        bindings: [bound(reach)],
      } as ScenarioStep),
    ).toBe(false);
  // The Task's own transition body is fixed.
  const done = plan("lk-complete-a-01");
  expect(done.pins).toEqual({ json: { from_version: 1, action: "complete" } });
  expect(
    matchesM63Step(
      stepOf(done, { json: { from_version: 2, action: "complete" } }),
    ),
  ).toBe(false);
  expect(
    matchesM63Step(
      stepOf(done, { json: { from_version: 1, action: "reopen" } }),
    ),
  ).toBe(false);
  // The method, the bearer and the route are those of the plan.
  const probe = plan("lk-full-a00-owner");
  expect(matchesM63Step(stepOf(probe, { method: "PUT" }))).toBe(false);
  expect(matchesM63Step(stepOf(probe, { kind: "probe" }))).toBe(false);
  expect(
    matchesM63Step(stepOf(plan("lk-full-a00-writer"), { bearer: "owner" })),
  ).toBe(false);
});

it("refuses a model step whose prefix form, visibility or world differs, and lets only an id slot and the derived prefix be bound", () => {
  const shared = plan("lk-model-shared-owner");
  expect(shared.pins).toMatchObject({
    prefix: { shared: "profiles" },
    visible: "all",
  });
  const world = (shared.pins?.world ?? []) as {
    id: unknown;
    state: string;
    title: string;
  }[];
  expect(world).toHaveLength(28);
  expect(world.every((entry) => entry.id === null)).toBe(true);
  expect(world.filter((entry) => entry.state === "done")).toHaveLength(2);
  expect(world.filter((entry) => entry.state === "deleted")).toHaveLength(2);
  const idSlots = world.map((_, at) => bound(`/world/${at}/id`));
  const authored = { ...stepOf(shared), bindings: idSlots } as ScenarioStep;
  expect(matchesM63Step(authored)).toBe(true);
  for (const change of [
    { prefix: { shared: "profiles", upper: true } },
    { prefix: { literal: "1" } },
    { visible: ["m63-a"] },
    { world: world.slice(1) },
    {
      world: world.map((entry, at) =>
        at === 1 ? { ...entry, state: "open" } : entry,
      ),
    },
  ])
    expect(
      matchesM63Step({
        ...authored,
        input: { ...(authored.input as object), ...change },
      } as ScenarioStep),
    ).toBe(false);
  // A binding over a field of the world other than its ids, over the whole world, or over the prefix form.
  for (const reach of [
    "/world",
    "/world/0/title",
    "/world/0/state",
    "/visible",
    "/prefix",
    "/prefix/shared",
  ])
    expect(
      matchesM63Step({
        ...authored,
        bindings: [...idSlots, bound(reach)],
      } as ScenarioStep),
    ).toBe(false);
  // The derived prefix: its one slot may be bound, nothing else of the prefix.
  const nine = plan("lk-model-nine-owner");
  expect(nine.pins).toMatchObject({ prefix: { from: null, length: 9 } });
  const nineSteps = {
    ...stepOf(nine),
    bindings: [...idSlots, bound("/prefix/from")],
  } as ScenarioStep;
  expect(matchesM63Step(nineSteps)).toBe(true);
  expect(
    matchesM63Step({
      ...nineSteps,
      bindings: [...idSlots, bound("/prefix/length")],
    } as ScenarioStep),
  ).toBe(false);
  // The writer and the other Token see one Profile each; the Owner sees all.
  expect(plan("lk-model-shared-writer").pins).toMatchObject({
    visible: ["m63-a"],
  });
  expect(plan("lk-model-shared-other").pins).toMatchObject({
    visible: ["m63-b"],
  });
});

it("plans the six probe arms with their statuses and route fixed, and gives only them a probe's body rules", () => {
  const arms = [
    ["lk-unknown-param", "GET", "/tasks/lookup?prefix=1&limit=1", false],
    ["lk-upper-param", "GET", "/tasks/lookup?PREFIX=1", false],
    ["lk-method-post", "POST", "/tasks/lookup?prefix=1", true],
    ["lk-method-put", "PUT", "/tasks/lookup?prefix=1", true],
    ["lk-method-patch", "PATCH", "/tasks/lookup?prefix=1", true],
    ["lk-method-delete", "DELETE", "/tasks/lookup?prefix=1", false],
  ] as const;
  for (const [id, method, path, json] of arms) {
    const arm = plan(id);
    expect(arm.kind).toBe("probe");
    expect(arm.method).toBe(method);
    expect(arm.bearer).toBe("owner");
    expect(arm.pins).toEqual({
      path,
      statuses: [400],
      ...(json && { json: {} }),
    });
    expect(matchesM63Step(stepOf(arm))).toBe(true);
    // Neither the status list, the route nor the body is the step's to change.
    for (const change of [
      { statuses: [400, 500] },
      { statuses: undefined },
      { path: `${path}&x=1` },
      ...(json ? [{ json: undefined }] : []),
    ])
      expect(matchesM63Step(stepOf(arm, change))).toBe(false);
    // No other body is carried: a raw one, or a JSON one where the plan has none, by a literal or by a binding.
    expect(arm.absent).toEqual(json ? ["body"] : ["json", "body"]);
    for (const change of [
      { body: "{}" },
      ...(json ? [] : [{ json: {} }, { json: null }]),
    ])
      expect(matchesM63Step(stepOf(arm, change))).toBe(false);
    for (const reach of ["/body", "/json"])
      expect(
        matchesM63Step({
          ...stepOf(arm),
          bindings: [bound(reach)],
        } as ScenarioStep),
      ).toBe(false);
    expect(matchesM63Step(stepOf(arm, { kind: "request" }))).toBe(false);
    // A named status reads its body as a request does: the instant of the 400 is the build's own.
    expect(m63Normalization(stepOf(arm), "/body/generated_at")?.kind).toBe(
      "instant",
    );
    expect(m63Normalization(stepOf(arm), "/status")).toBeUndefined();
    expect(m63Normalization(stepOf(arm), "/body/code")).toBeUndefined();
    expect(
      m63Normalization(
        stepOf(arm, { statuses: [400, 500] }),
        "/body/generated_at",
      ),
    ).toBeUndefined();
  }
  // Another probe of M6-3, which names no status, has no leaf rule at all.
  const purge = m63Plan("purge-route-probe");
  expect(purge?.kind).toBe("probe");
  expect(purge?.pins?.statuses).toBeUndefined();
  if (purge === undefined) throw new Error("purge-route-probe");
  expect(matchesM63Step(stepOf(purge))).toBe(true);
  expect(m63Normalization(stepOf(purge), "/body/generated_at")).toBeUndefined();
});

it("plans the audit steps with nothing to change", () => {
  for (const id of ["lk-window", "lk-rows"]) {
    const each = plan(id);
    expect(each.pins).toBeUndefined();
    expect(matchesM63Step(stepOf(each))).toBe(true);
  }
  expect(matchesM63Step(stepOf(plan("lk-rows"), { kind: "auth-window" }))).toBe(
    false,
  );
});

import { Schema } from "effect";
import { expect, it } from "vitest";
import { m63Plan, matchesM63Step } from "../src/oracle-m63-steps.ts";
import { m65CutPlans } from "../src/oracle-m65-cut-plans.ts";
import type { ScenarioStep } from "../src/scenario.ts";
import { JsonPointer } from "../src/scenario-pointer.ts";

const pointer = Schema.decodeUnknownSync(JsonPointer);
type Plan = (typeof m65CutPlans)[number];
const plan = (id: string) => {
  const found = m65CutPlans.find((each) => each.id === id);
  if (!found) throw new Error(id);
  return found;
};
const streamKinds = ["open", "read"];

/** The step as its author writes it: the plan's own fields and pins, a null where an earlier reply fills. */
function stepOf(each: Plan, change: Record<string, unknown> = {}) {
  const bindings = (each.segments ?? []).flatMap((segment, index) =>
    segment === null
      ? [
          {
            inputPath: pointer(`/segments/${index}`),
            step: "dc-create-b1",
            path: pointer("/body/id"),
          },
        ]
      : [],
  );
  return {
    id: each.id,
    surface: streamKinds.includes(each.kind) ? "sse" : "http",
    input: {
      kind: each.kind,
      ...(each.method && { method: each.method }),
      ...(each.segments && { segments: each.segments }),
      ...(each.bearer && { bearer: each.bearer }),
      ...each.pins,
      ...change,
    },
    expect: [],
    ...(bindings.length > 0 && { bindings }),
  } as unknown as ScenarioStep;
}

it("plans the 25 steps of http-m65-delete-cut once, in the order they run, and each matches the step as authored", () => {
  expect(m65CutPlans.map(({ id }) => id)).toEqual([
    "dc-create-b0",
    "dc-create-b1",
    "dc-delete-b1",
    "dc-window",
    "dc-open-other",
    "dc-ready-other",
    "dc-open-owner",
    "dc-ready-owner",
    "dc-back-other-1",
    "dc-back-other-2",
    "dc-back-other-3",
    "dc-back-other-4",
    "dc-back-owner-1",
    "dc-back-owner-2",
    "dc-back-owner-3",
    "dc-back-owner-4",
    "dc-apply",
    "dc-after-other-1",
    "dc-after-other-2",
    "dc-after-owner-1",
    "dc-after-owner-2",
    "dc-after-owner-3",
    "dc-after-owner-4",
    "dc-read-revoked",
    "dc-rows",
  ]);
  for (const each of m65CutPlans) {
    expect(m63Plan(each.id)).toBe(each);
    expect(matchesM63Step(stepOf(each))).toBe(true);
  }
  const kinds: Record<string, number> = {};
  for (const { kind } of m65CutPlans) kinds[kind] = (kinds[kind] ?? 0) + 1;
  expect(kinds).toEqual({
    request: 5,
    "auth-window": 1,
    open: 2,
    read: 16,
    "auth-rejections": 1,
  });
});

it("pins the Task deletion before the streams open to one Task of the Profile, by a slot an earlier reply fills", () => {
  const each = plan("dc-delete-b1");
  expect([each.method, each.segments, each.bearer]).toEqual([
    "DELETE",
    ["profiles", "m63-b", "tasks", null],
    "owner",
  ]);
  expect(each.pins).toEqual({ query: { from_version: "1" } });
  expect(each.absent).toEqual(["json", "body"]);
  const unplanned: Record<string, unknown>[] = [
    { query: { from_version: "2" } },
    { query: {} },
    { query: undefined },
    { query: { from_version: "1", extra: "1" } },
    { json: { with_tasks: true } },
    { body: "{}" },
    { bearer: "other" },
    { segments: ["profiles", "m63-a", "tasks", null] },
    { segments: ["profiles", "m63-b", "tasks"] },
    { method: "POST" },
  ];
  for (const change of unplanned)
    expect(matchesM63Step(stepOf(each, change))).toBe(false);
  // The Task a binding fills is reached through the slot, and through no other field.
  const bound = stepOf(each) as unknown as {
    bindings: { inputPath: string }[];
  };
  expect(bound.bindings.map(({ inputPath }) => inputPath)).toEqual([
    "/segments/3",
  ]);
  expect(
    matchesM63Step({
      ...stepOf(each),
      bindings: [
        {
          inputPath: pointer("/query/from_version"),
          step: "dc-create-b1",
          path: pointer("/body/id"),
        },
      ],
    } as unknown as ScenarioStep),
  ).toBe(false);
});

it("pins the creates, the deletion of the Profile and the rows read to what the Scenario sends", () => {
  expect(plan("dc-create-b0").pins).toEqual({ json: { title: "m65-0" } });
  expect(plan("dc-create-b1").pins).toEqual({ json: { title: "m65-1" } });
  expect(plan("dc-apply").pins).toEqual({
    json: { with_tasks: true, dry_run: false },
  });
  expect(plan("dc-rows").pins).toEqual({ profile: "m63-b" });
  expect(plan("dc-read-revoked").bearer).toBe("other");
  const unplanned: [string, Record<string, unknown>][] = [
    ["dc-create-b0", { json: { title: "m65-1" } }],
    ["dc-create-b1", { json: { title: "m65-0" } }],
    ["dc-create-b1", { json: { title: "m65-1", extra: true } }],
    ["dc-apply", { json: { with_tasks: true, dry_run: true } }],
    ["dc-apply", { json: { with_tasks: false, dry_run: false } }],
    ["dc-apply", { json: { with_tasks: true } }],
    ["dc-apply", { json: undefined }],
    ["dc-apply", { bearer: "other" }],
    ["dc-rows", { profile: "m63-a" }],
    ["dc-rows", { profile: undefined }],
    ["dc-read-revoked", { bearer: "owner" }],
    ["dc-read-revoked", { json: {} }],
  ];
  for (const [id, change] of unplanned)
    expect(matchesM63Step(stepOf(plan(id), change))).toBe(false);
});

import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { scenarioExtraTokens } from "../src/m63-setup.ts";
import {
  m63CliPlan,
  m63Plan,
  matchesM63Step,
} from "../src/oracle-m63-steps.ts";
import {
  m65DeleteRulesCliPlans,
  m65DeleteRulesPlans,
} from "../src/oracle-m65-delete-plans.ts";
import type { ScenarioStep } from "../src/scenario.ts";
import { JsonPointer } from "../src/scenario-pointer.ts";

const pointer = Schema.decodeUnknownSync(JsonPointer);
type Plan = (typeof m65DeleteRulesPlans)[number];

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
  const input = {
    kind: plan.kind,
    ...(plan.method && { method: plan.method }),
    ...(plan.segments && { segments: plan.segments }),
    ...(plan.bearer && { bearer: plan.bearer }),
    ...plan.pins,
    ...change,
  };
  return {
    id: plan.id,
    surface: "http",
    input,
    expect: [],
    ...(bindings.length > 0 && { bindings }),
  } as unknown as ScenarioStep;
}
const plan = (id: string) => {
  const found = m65DeleteRulesPlans.find((each) => each.id === id);
  if (!found) throw new Error(id);
  return found;
};

it("plans every step of http-m65-delete-rules once, in the shared registries, and each matches the step as authored", () => {
  expect(m65DeleteRulesPlans).toHaveLength(48);
  expect(new Set(m65DeleteRulesPlans.map(({ id }) => id)).size).toBe(48);
  expect(m65DeleteRulesPlans.every(({ id }) => id.startsWith("dr-"))).toBe(
    true,
  );
  for (const each of m65DeleteRulesPlans) {
    expect(m63Plan(each.id)).toBe(each);
    expect(matchesM63Step(stepOf(each))).toBe(true);
  }
  const kinds: Record<string, number> = {};
  for (const { kind } of m65DeleteRulesPlans)
    kinds[kind] = (kinds[kind] ?? 0) + 1;
  expect(kinds).toEqual({
    request: 29,
    probe: 16,
    "auth-window": 1,
    "auth-rejections": 1,
    "snapshot-files": 1,
  });
  // The one CLI step makes the empty Profile, as the session made its second one.
  expect(m65DeleteRulesCliPlans).toEqual([
    {
      id: "dr-init-d",
      argv: ["init", "--profile", "m63-d", "--format", "json"],
      output: "json",
    },
  ]);
  expect(m63CliPlan("dr-init-d")).toBe(m65DeleteRulesCliPlans[0]);
});

it("pins what each Profile deletion asks: the Profile, the two booleans, the caller and no other body", () => {
  const dry = { with_tasks: true, dry_run: true };
  // The six callers of the matrix ask for a dry run of m63-b, and none of them may carry an apply.
  for (const who of [
    "owner",
    "writer",
    "reader",
    "other",
    "unscoped",
    "unscoped-read",
    "revoked",
  ]) {
    const each = plan(`dr-auth-${who}`);
    expect(each.kind).toBe("request");
    expect(each.segments).toEqual(["profiles", "m63-b"]);
    expect(each.bearer).toBe(who === "revoked" ? "reader" : who);
    expect(each.pins).toEqual({ json: dry });
    expect(each.absent).toEqual(["body"]);
    expect(
      matchesM63Step(stepOf(each, { json: { ...dry, dry_run: false } })),
    ).toBe(false);
    expect(matchesM63Step(stepOf(each, { json: undefined }))).toBe(false);
    expect(matchesM63Step(stepOf(each, { body: "{}" }))).toBe(false);
    expect(
      matchesM63Step(stepOf(each, { segments: ["profiles", "m63-a"] })),
    ).toBe(false);
  }
  // The callers with no valid credential carry no alias and the header they send.
  expect(plan("dr-auth-none").bearer).toBeUndefined();
  expect(plan("dr-auth-malformed").pins).toEqual({
    headers: { authorization: "Bearer not-a-credential" },
    json: dry,
  });
  expect(plan("dr-auth-session-shaped").pins).toEqual({
    headers: { authorization: `Bearer ses_${"0".repeat(64)}` },
    json: dry,
  });
  expect(
    matchesM63Step(stepOf(plan("dr-auth-malformed"), { bearer: "owner" })),
  ).toBe(false);
  // The rules arms ask for what their name says, dry or apply, with or without tasks.
  const asks = {
    "dr-missing-dry": ["never-present", { with_tasks: true, dry_run: true }],
    "dr-missing-apply": ["never-present", { with_tasks: true, dry_run: false }],
    "dr-notempty-b-dry": ["m63-b", { with_tasks: false, dry_run: true }],
    "dr-notempty-b-apply": ["m63-b", { with_tasks: false, dry_run: false }],
    "dr-notempty-a-dry": ["m63-a", { with_tasks: false, dry_run: true }],
    "dr-notempty-a-apply": ["m63-a", { with_tasks: false, dry_run: false }],
    "dr-empty-d-dry": ["m63-d", { with_tasks: false, dry_run: true }],
  } as const;
  for (const [id, [profile, json]] of Object.entries(asks)) {
    const each = plan(id);
    expect(each.segments).toEqual(["profiles", profile]);
    expect(each.bearer).toBe("owner");
    expect(each.pins).toMatchObject({ json });
    expect(
      matchesM63Step(
        stepOf(each, { json: { ...json, dry_run: !json.dry_run } }),
      ),
    ).toBe(false);
    expect(
      matchesM63Step(
        stepOf(each, { json: { ...json, with_tasks: !json.with_tasks } }),
      ),
    ).toBe(false);
  }
});

it("names the statuses each probe may see and the body each carries", () => {
  const statuses: Record<string, readonly number[] | undefined> = {
    "dr-body-text-plain": [415],
    "dr-query-unknown": [400],
    "dr-path-none": [404],
    "dr-path-space": [404],
    "dr-path-encoded-slash": [404],
    "dr-path-long": [404],
    "dr-missing-dry": [404],
    "dr-missing-apply": [404],
    "dr-notempty-b-dry": [422],
    "dr-notempty-b-apply": [422],
    "dr-notempty-a-dry": [422],
    "dr-notempty-a-apply": [422],
    "dr-method-get": undefined,
  };
  for (const [id, list] of Object.entries(statuses)) {
    const each = plan(id);
    expect(each.kind).toBe("probe");
    expect(each.pins?.statuses).toEqual(list);
    if (list !== undefined) {
      expect(matchesM63Step(stepOf(each, { statuses: [...list, 500] }))).toBe(
        false,
      );
      expect(matchesM63Step(stepOf(each, { statuses: undefined }))).toBe(false);
    }
  }
  // Three of the four methods the route does not declare carry the dry-run body, the fourth none.
  for (const method of ["post", "put", "patch"])
    expect(plan(`dr-method-${method}`).pins).toEqual({
      json: { with_tasks: true, dry_run: true },
    });
  expect(plan("dr-method-get").pins).toBeUndefined();
  expect(plan("dr-method-get").absent).toEqual(["json", "body"]);
  // The four odd paths are literal and carry no segments (a path of dots is refused by the Driver before it is sent).
  expect(plan("dr-path-long").pins).toMatchObject({
    path: `/profiles/${"x".repeat(300)}`,
  });
  expect(plan("dr-path-none").segments).toBeUndefined();
  // The raw bodies are literal, with the header they are sent under.
  expect(plan("dr-body-invalid-json").pins).toEqual({
    body: "{not json",
    headers: { "content-type": "application/json" },
  });
  expect(plan("dr-body-invalid-json").absent).toEqual(["json"]);
  expect(plan("dr-body-text-plain").pins?.headers).toEqual({
    "content-type": "text/plain",
  });
  // A wrong body, header or path is a different step.
  expect(
    matchesM63Step(stepOf(plan("dr-body-invalid-json"), { body: "{}" })),
  ).toBe(false);
  expect(
    matchesM63Step(stepOf(plan("dr-path-space"), { path: "/profiles/m63-b" })),
  ).toBe(false);
});

it("gives the unscoped read-only Token to this Scenario and the lookup, and to no other", () => {
  expect([...scenarioExtraTokens]).toEqual([
    ["http-m65-lookup", ["unscoped-read"]],
    ["http-m65-delete-rules", ["unscoped-read"]],
  ]);
});

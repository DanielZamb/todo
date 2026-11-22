import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { m63Normalization } from "../src/oracle-m63.ts";
import {
  m63CliPlan,
  m63Plan,
  matchesM63Step,
} from "../src/oracle-m63-steps.ts";
import {
  m65DeleteCliPlans,
  m65DeletePlans,
} from "../src/oracle-m65-delete-apply-plans.ts";
import type { ScenarioStep } from "../src/scenario.ts";
import { JsonPointer } from "../src/scenario-pointer.ts";

const pointer = Schema.decodeUnknownSync(JsonPointer);
type Plan = (typeof m65DeletePlans)[number];

/** The step as its author writes it: the plan's own fields and pins, a null where an earlier reply fills. */
function stepOf(plan: Plan, change: Record<string, unknown> = {}) {
  const bindings = [
    ...(plan.segments ?? []).flatMap((segment, index) =>
      segment === null
        ? [
            {
              inputPath: pointer(`/segments/${index}`),
              step: "earlier",
              path: pointer("/body/id"),
            },
          ]
        : [],
    ),
    ...(plan.free ?? []).map((inputPath) => ({
      inputPath: pointer(inputPath),
      step: "earlier",
      path: pointer("/body/id"),
    })),
  ];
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
  const found = m65DeletePlans.find((each) => each.id === id);
  if (!found) throw new Error(id);
  return found;
};

it("plans every step of http-m65-delete once, in the shared registries, and each matches the step as authored", () => {
  expect(m65DeletePlans).toHaveLength(47);
  expect(new Set(m65DeletePlans.map(({ id }) => id)).size).toBe(47);
  expect(m65DeletePlans.every(({ id }) => id.startsWith("dl-"))).toBe(true);
  for (const each of m65DeletePlans) {
    expect(m63Plan(each.id)).toBe(each);
    expect(matchesM63Step(stepOf(each))).toBe(true);
  }
  const kinds: Record<string, number> = {};
  for (const { kind } of m65DeletePlans) kinds[kind] = (kinds[kind] ?? 0) + 1;
  expect(kinds).toEqual({
    request: 19,
    probe: 19,
    "snapshot-files": 7,
    "auth-window": 1,
    "auth-rejections": 1,
  });
  expect(m65DeleteCliPlans).toEqual([
    {
      id: "dl-init-b-again",
      argv: ["init", "--profile", "m63-b", "--format", "json"],
      output: "json",
    },
  ]);
  expect(m63CliPlan("dl-init-b-again")).toBe(m65DeleteCliPlans[0]);
});

it("pins what each deletion asks, so a dry run cannot be an apply and an apply cannot be a dry run", () => {
  const asks = {
    "dl-dry": { with_tasks: true, dry_run: true },
    "dl-apply": { with_tasks: true, dry_run: false },
    "dl-delete-second": { with_tasks: true, dry_run: false },
    "dl-again-apply": { with_tasks: true, dry_run: false },
    "dl-again-dry": { with_tasks: true, dry_run: true },
    "dl-last-with-tasks-dry": { with_tasks: true, dry_run: true },
    "dl-last-with-tasks-apply": { with_tasks: true, dry_run: false },
    "dl-last-without-tasks-dry": { with_tasks: false, dry_run: true },
    "dl-last-without-tasks-apply": { with_tasks: false, dry_run: false },
  } as const;
  for (const [id, json] of Object.entries(asks)) {
    const each = plan(id);
    expect(each.bearer).toBe("owner");
    expect(each.pins).toMatchObject({ json });
    expect(each.absent).toEqual(["body"]);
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
    expect(matchesM63Step(stepOf(each, { body: "{}" }))).toBe(false);
  }
  // The deletion of m63-b is for the first four, and the last Profile m63-a is for the last four.
  for (const id of ["dl-dry", "dl-apply", "dl-delete-second", "dl-again-dry"])
    expect(plan(id).segments).toEqual(["profiles", "m63-b"]);
  for (const id of Object.keys(asks).filter((each) =>
    each.startsWith("dl-last"),
  ))
    expect(plan(id).segments).toEqual(["profiles", "m63-a"]);
  // Restore: the Snapshot id is the one slot, a dry run is not an apply.
  for (const [id, dry] of [
    ["dl-restore-dry", true],
    ["dl-restore-apply", false],
  ] as const) {
    const each = plan(id);
    expect(each.segments).toEqual(["snapshots", null, "restore"]);
    expect(each.pins).toEqual({ json: { dry_run: dry } });
    expect(matchesM63Step(stepOf(each, { json: { dry_run: !dry } }))).toBe(
      false,
    );
  }
  // The Task a batch edit names is the one slot of its body, filled by a binding at that key only.
  const batch = plan("dl-matrix-batch-dry");
  expect(batch.free).toEqual(["/json/items/0/task_id"]);
  expect(matchesM63Step(stepOf(batch))).toBe(true);
  expect(
    matchesM63Step({
      ...stepOf(batch),
      bindings: [
        {
          inputPath: pointer("/json/changes/title"),
          step: "earlier",
          path: pointer("/body/id"),
        },
      ],
    } as ScenarioStep),
  ).toBe(false);
});

it("gives a Restore's report the rules of its own leaves and no other step's", () => {
  const apply = stepOf(plan("dl-restore-apply"));
  const kind = (step: ScenarioStep, path: string) =>
    m63Normalization(step, path)?.valueType;
  // The generation (stated twice), the Snapshot's id and the safety Snapshot's own digest, size, copy and schema.
  expect(kind(apply, "/body/operation_position/generation")).toBe("UUID");
  expect(kind(apply, "/body/generation")).toBe("UUID");
  expect(kind(apply, "/body/id")).toBe("UUID");
  expect(kind(apply, "/body/safety_snapshot/id")).toBe("UUID");
  expect(kind(apply, "/body/safety_snapshot/created_at")).toBe(
    "RFC 3339 UTC instant",
  );
  expect(kind(apply, "/body/safety_snapshot/sha256")).toBe(
    "SHA-256 digest, 64 lowercase hexadecimal digits",
  );
  expect(kind(apply, "/body/safety_snapshot/size")).toBe(
    "positive integer byte count",
  );
  expect(kind(apply, "/body/safety_snapshot/path")).toBe(
    "absolute path of a Snapshot copy, <id>.sqlite",
  );
  expect(kind(apply, "/body/safety_snapshot/schema_version")).toBe(
    "positive integer schema version",
  );
  // The positions and the counts are the Scenario's to state: not volatile.
  for (const path of [
    "/body/operation_position/seq",
    "/body/seq_before",
    "/body/seq_after",
    "/body/seq_delta",
    "/body/task_counts/0/before",
    "/body/safety_snapshot/seq",
    "/body/safety_snapshot/reason",
    "/body/dry_run",
    // The leaves a safety Snapshot has are its own: the same names under another parent are not.
    "/body/task_counts/0/size",
    "/body/task_counts/0/sha256",
    "/body/task_counts/0/path",
    "/body/task_counts/0/schema_version",
    "/body/operation_position/size",
    "/body/operation_position/path",
  ])
    expect(kind(apply, path)).toBeUndefined();
  // A leaf of the same name elsewhere is not a Restore's: another step shows no generation or digest rule.
  const create = stepOf(plan("dl-gone-create"));
  for (const path of [
    "/body/generation",
    "/body/safety_snapshot/sha256",
    "/body/safety_snapshot/size",
    "/body/safety_snapshot/path",
    "/body/safety_snapshot/schema_version",
  ])
    expect(kind(create, path)).toBeUndefined();
  const made = m63Plan("snap-create-existing");
  if (made === undefined) throw new Error("snap-create-existing");
  expect(kind(stepOf(made), "/body/generation")).toBeUndefined();
  expect(kind(stepOf(made), "/body/safety_snapshot/sha256")).toBeUndefined();
  // The dry run's report holds "initial" and no safety Snapshot, and its Snapshot id is a leaf like the apply's.
  expect(kind(stepOf(plan("dl-restore-dry")), "/body/id")).toBe("UUID");
});

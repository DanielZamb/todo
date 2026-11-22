import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { m63Accepts, m63Normalization } from "../src/oracle-m63.ts";
import { matchesM63Step } from "../src/oracle-m63-steps.ts";
import {
  isProfileScopePosition,
  profileScopeCliPlans,
  profileScopeHttpPlans,
  profileScopeScenario,
  profileScopeSteps,
  profileScopeSteps as steps,
} from "../src/oracle-profile-scope.ts";
import { oracleRules } from "../src/oracle-rules.ts";
import { decodeScenario } from "../src/scenario.ts";

// P1 886e3d5a. The Scenario file is candidate 15's literals around the inputs of
// harness/src/oracle-profile-scope.ts. These tests keep the two together and keep the witnesses honest.

const file = new URL("../scenarios/cli-profile-scope.json", import.meta.url);
const document = JSON.parse(readFileSync(file, "utf8"));
const scenario = decodeScenario(document);
const withWitness = (
  change: (witnesses: Record<string, unknown>[]) => void,
) => {
  const copy = structuredClone(document) as {
    differences: Record<string, unknown>[];
  };
  change(copy.differences);
  return copy;
};

it("runs the plan: the same steps, in the same order, with the same inputs and bindings", () => {
  expect(scenario.id).toBe(profileScopeScenario);
  expect(scenario.steps.map(({ id }) => id)).toEqual(
    profileScopeSteps.map(({ id }) => id),
  );
  for (const [index, planned] of profileScopeSteps.entries()) {
    const step = scenario.steps[index];
    expect(step?.surface).toBe(planned.surface);
    expect(step?.input).toEqual(planned.input);
    expect(step?.bindings ?? []).toEqual(planned.bindings ?? []);
  }
});

it("brackets every arm: each rows step counts from the position of the arm's own opening write", () => {
  const arms = new Set(
    scenario.steps
      .map(({ id }) => /^ps-([a-z]+)-open$/u.exec(id)?.[1])
      .filter((arm): arm is string => arm !== undefined),
  );
  expect([...arms]).toEqual(["a", "b", "c", "d", "h", "e", "g", "f", "i"]);
  const ids = scenario.steps.map(({ id }) => id);
  for (const arm of arms) {
    const open = `ps-${arm}-open`;
    const close = `ps-${arm}-close`;
    expect(ids.indexOf(open)).toBeLessThan(ids.indexOf(close));
    // Every rows step of the arm counts from its own opening write and sits before its closing write.
    for (const step of scenario.steps) {
      const input = step.input as { kind?: string };
      if (input.kind !== "auth-rejections" || !step.id.startsWith(`ps-${arm}`))
        continue;
      expect(ids.indexOf(step.id)).toBeLessThan(ids.indexOf(close));
      expect(step.bindings?.[0]).toEqual({
        inputPath: "/since",
        step: open,
        path: "/output/value/operation_position/seq",
      });
    }
  }
  // The span steps (the operations between two positions) are gone: the Scenario opts in to outcome
  // parity, and no step counts operations any more.
  expect(ids.filter((id) => id.endsWith("-span"))).toEqual([]);
  for (const step of scenario.steps) {
    const { kind } = step.input as { kind?: string };
    expect(kind).not.toBe("audit-span");
    expect(kind).not.toBe("auth-window");
  }
  expect(document.parity).toBe("outcome");
});

it("plans every CLI step and every HTTP request as exactly one planned operation, so the classifier knows its leaves", () => {
  const planned = scenario.steps.filter(
    (step) =>
      step.surface === "cli" ||
      (step.input as { kind?: string }).kind === "request",
  );
  expect(planned.length).toBe(
    profileScopeCliPlans.length + profileScopeHttpPlans.length,
  );
  for (const step of planned) expect(matchesM63Step(step), step.id).toBe(true);
  // The audit steps are no plan: they carry nothing volatile, so no rule applies to them.
  for (const step of scenario.steps)
    if (
      (step.input as { kind?: string }).kind?.startsWith("audit") ||
      (step.input as { kind?: string }).kind === "auth-rejections" ||
      (step.input as { kind?: string }).kind === "auth-window"
    )
      expect(matchesM63Step(step), step.id).toBe(false);
});

it("registers the position of its own writes and nobody else's, as a positive integer", () => {
  const open = scenario.steps.find(({ id }) => id === "ps-a-open");
  if (!open) throw new Error("ps-a-open is missing");
  expect(
    m63Normalization(open, "/output/value/operation_position/seq")?.kind,
  ).toBe("position");
  expect(
    m63Normalization(open, "/output/value/operation_position/generation"),
  ).toBeUndefined();
  expect(
    isProfileScopePosition("ps-a-open", "/body/operation_position/seq"),
  ).toBe(true);
  expect(
    isProfileScopePosition(
      "move-mover",
      "/output/value/operation_position/seq",
    ),
  ).toBe(false);
  expect(m63Accepts("position", 1)).toBe(true);
  expect(m63Accepts("position", 0)).toBe(false);
  expect(m63Accepts("position", "7")).toBe(false);
  expect(m63Accepts("position", 1.5)).toBe(false);
});

it("witnesses exactly the rows the Ledger names, each location once", () => {
  const witnesses = scenario.differences ?? [];
  const byRow = new Map<string, number>();
  for (const { row } of witnesses) byRow.set(row, (byRow.get(row) ?? 0) + 1);
  expect(Object.fromEntries(byRow)).toEqual({
    "cli.task-version.add.task": 57,
    "http.header.contract-major": 14,
  });
  const places = witnesses.map(({ step, path }) => `${step}:${path}`);
  expect(new Set(places).size).toBe(places.length);
  expect(() => oracleRules(scenario)).not.toThrow();
});

it("refuses a witness that moves a literal, a step or a pointer the Ledger fixed", () => {
  // The contract-major header of a response: absent on candidate 15, "1" on the rewrite.
  const first = (witnesses: Record<string, unknown>[]) => {
    const found = witnesses.find(
      ({ row, step, path }) =>
        row === "http.header.contract-major" &&
        step === "ps-g-http-owner-absent" &&
        path === "/headers/x-todo-contract-major",
    );
    if (!found) throw new Error("no contract-major witness");
    return found;
  };
  // A literal that is not the Ledger's.
  expect(() =>
    oracleRules(
      decodeScenario(
        withWitness((witnesses) => {
          first(witnesses).rewrite = { kind: "value", value: "2" };
        }),
      ),
    ),
  ).toThrow("fixed literals");
  // A pointer the row does not place.
  expect(() =>
    oracleRules(
      decodeScenario(
        withWitness((witnesses) => {
          first(witnesses).path = "/headers/x-todo-contract-minor";
        }),
      ),
    ),
  ).toThrow("outside the Ledger operation or pointer");
  // A step the row does not apply to (a CLI step has no response headers).
  expect(() =>
    oracleRules(
      decodeScenario(
        withWitness((witnesses) => {
          first(witnesses).step = "ps-seed";
        }),
      ),
    ),
  ).toThrow("outside the Ledger operation or pointer");
  // A row without a spec or without an approved ruling.
  expect(() =>
    oracleRules(
      decodeScenario(
        withWitness((witnesses) => {
          first(witnesses).ruling = "decisions.md#another ruling";
        }),
      ),
    ),
  ).toThrow("exact ruling");
});

// A build writes ONE rejected-authorization row for each credential, Profile, action, detail and UTC
// minute. Since P1 dc37e014 a refused Move or Copy to a hidden destination is `authenticate` under that
// destination, the key of an earlier arm's refused list there: in one probe the later arm's row was
// absent from the rewrite (deduplicated against the earlier arm's, filed in the same minute) and the
// Scenario would have passed or failed by the clock. So no two arms may refuse the same credential on
// the same Profile, destination included, unless the Profile is never reached. This table is every
// (credential, Profile) two arms name, each with the reason it is harmless.
const armOf = (id: string) =>
  /^ps-d\d\d-/u.test(id) ? "d" : (/^ps-([a-z])\d?-/u.exec(id)?.[1] ?? "-");
const flagValue = (argv: readonly (string | null)[], name: string) => {
  const at = argv.indexOf(name);
  return at < 0 ? undefined : argv[at + 1];
};

it("keeps every arm's refusals on keys no other arm files, but for two shares that never refuse", () => {
  const named = new Map<string, Set<string>>();
  const add = (arm: string, credential: string, profile: unknown) => {
    const key = `${credential}|${String(profile)}`;
    named.set(key, (named.get(key) ?? new Set()).add(arm));
  };
  for (const step of steps) {
    const arm = armOf(step.id);
    const input = step.input as {
      argv?: (string | null)[];
      kind?: string;
      bearer?: string;
      segments?: (string | null)[];
      json?: { destination_profile?: string };
    };
    if (step.surface === "cli" && input.argv) {
      const credential =
        flagValue(input.argv, "--credential-profile") ?? "m63-owner";
      if (credential === "m63-owner") continue;
      add(arm, credential, flagValue(input.argv, "--profile"));
      const destination = flagValue(input.argv, "--to");
      if (destination) add(arm, credential, destination);
    } else if (input.kind === "request" && input.bearer !== "owner") {
      add(arm, input.bearer ?? "", input.segments?.[1]);
      if (input.json?.destination_profile)
        add(arm, input.bearer ?? "", input.json.destination_profile);
    }
  }
  const shared = [...named]
    .filter(([, arms]) => arms.size > 1)
    .map(([key, arms]) => [key, [...arms].join(",")]);
  expect(shared).toEqual([
    // Arm D's Move and Copy name m63-b as the destination, but their source (a fresh Profile the writer
    // cannot see) is refused first, so m63-b is never reached and nothing is filed under it.
    ["m63-writer|m63-b", "b,d"],
    // m63-a is the writer's own Profile: arm E's and arm G's Moves leave from it, authorized.
    ["m63-writer|m63-a", "e,g"],
  ]);
  // Arm E's destination is a Profile of its own, which arm B's refused list on m63-b must not share.
  const destinationRows = steps.find(
    ({ id }) => id === "ps-e-destination-rows",
  );
  expect(destinationRows?.input).toMatchObject({ profile: "ps-dest" });
  const moves = steps.filter(({ id }) =>
    ["ps-e-move-hidden", "ps-e-move-reader", "ps-e-copy-hidden"].includes(id),
  );
  expect(moves.length).toBe(3);
  for (const { input } of moves)
    expect(flagValue((input as { argv: (string | null)[] }).argv, "--to")).toBe(
      "ps-dest",
    );
});

it("puts the reads and stream open on a deleted Profile in arm I, and files no witness for them", () => {
  const arm = scenario.steps.filter(({ id }) => id.startsWith("ps-i-"));
  expect(
    arm
      .filter(({ surface, input }) => {
        const { kind } = input as { kind?: string };
        return surface === "http" && kind === "request";
      })
      .map(({ id }) => id),
  ).toEqual([
    "ps-i-delete",
    "ps-i-list",
    "ps-i-show",
    "ps-i-history",
    "ps-i-catalog",
    "ps-i-quick-add",
    "ps-i-events",
    "ps-i-owner-list",
    "ps-i-owner-events",
  ]);
  // Both builds file the same four rows under the deleted Profile (a read and an authenticate for the Token
  // and for the Owner, each `profile_deleted`): the only differences of the arm are the Owner's `add`
  // versions and the contract-major header of its requests. How many operations each build counts for the
  // arm is its own (D1 retired the span step that stated four).
  const rows = arm.find(({ id }) => id === "ps-i-rows");
  expect(
    rows?.expect
      .filter(({ path }) => path.endsWith("/action"))
      .map((entry) => ("value" in entry ? entry.value : undefined)),
  ).toEqual(["read", "authenticate", "read", "authenticate"]);
  expect(
    rows?.expect
      .filter(({ path }) => path.endsWith("/detail"))
      .map((entry) => ("value" in entry ? entry.value : undefined)),
  ).toEqual([
    "profile_deleted",
    "profile_deleted",
    "profile_deleted",
    "profile_deleted",
  ]);
  expect(arm.find(({ id }) => id === "ps-i-span")).toBeUndefined();
  const witnessed = (scenario.differences ?? [])
    .filter(({ step }) => step.startsWith("ps-i-"))
    .map(({ row }) => row);
  expect(new Set(witnessed)).toEqual(
    new Set(["cli.task-version.add.task", "http.header.contract-major"]),
  );
  expect(
    witnessed.filter((row) => row === "http.header.contract-major").length,
  ).toBe(9);
});

// P1 79f92716, unit D1. Unit D's rule ("parity is the outcome, not the method", the owner, 2026-11-22 12:30)
// makes the five `cli.audit.*` Ledger rows redundant: the Scenario opts in with `"parity": "outcome"`, so a
// refusal row the rewrite files and candidate 15 does not is a `refusal-row` record, and the label of a row
// is the build's own. The 28 witnesses of the five rows are retired with their rows. The table below is those
// witnesses, as the Scenario held them before this unit (steps, pointers and the candidate's literal): it is
// how the tests below keep the literals the Scenario states now equal to what the Ledger fixed for
// candidate 15, so a retirement can never move what candidate 15 is held to.
const heldByTheCandidate: readonly (readonly [
  string,
  string,
  string,
  unknown,
])[] = [
  ["cli.audit.refused-read-label", "ps-b-rows", "/rows/0/action", "read"],
  ["cli.audit.preparatory-read", "ps-c-rows", "/rows/0/action", "mutate"],
  ["cli.audit.refused-read-label", "ps-d01-rows", "/rows/0/action", "read"],
  ["cli.audit.refused-read-label", "ps-d02-rows", "/rows/0/action", "read"],
  ["cli.audit.refused-read-label", "ps-d03-rows", "/rows/0/action", "read"],
  ["cli.audit.refused-read-label", "ps-d04-rows", "/rows/0/action", "read"],
  ["cli.audit.refused-read-label", "ps-d05-rows", "/rows/0/action", "read"],
  ["cli.audit.preparatory-read", "ps-d09-rows", "/rows/0/action", "mutate"],
  ["cli.audit.preparatory-read", "ps-d10-rows", "/rows/0/action", "mutate"],
  ["cli.audit.preparatory-read", "ps-d19-rows", "/rows/0/action", "mutate"],
  ["cli.audit.preparatory-read", "ps-d20-rows", "/rows/0/action", "mutate"],
  ["cli.audit.preparatory-read", "ps-d21-rows", "/rows/0/action", "mutate"],
  ["cli.audit.preparatory-read", "ps-d22-rows", "/rows/0/action", "mutate"],
  [
    "cli.audit.destination-label",
    "ps-e-destination-rows",
    "/rows/1",
    {
      action: "authenticate",
      detail: "profile_scope",
      outcome: "rejected",
      reason: "auth",
      actor: "credential-3",
    },
  ],
  [
    "cli.audit.destination-label",
    "ps-e-revert-rows",
    "/rows/0/action",
    "mutate",
  ],
  [
    "cli.audit.row-profile-by-name",
    "ps-f-new-id-rows",
    "/rows/0/actor",
    "credential-2",
  ],
  [
    "cli.audit.row-profile-by-name",
    "ps-f-new-id-rows",
    "/rows/1",
    {
      action: "read",
      detail: "profile_scope",
      outcome: "rejected",
      reason: "auth",
      actor: "credential-3",
    },
  ],
];
const absentOnTheCandidate: readonly (readonly [string, string, string])[] = [
  ["cli.audit.refused-read-label", "ps-a-rows", "/rows/2"],
  ["cli.audit.refused-read-label", "ps-b-rows", "/rows/1"],
  ["cli.audit.preparatory-read", "ps-c-rows", "/rows/1"],
  ["cli.audit.preparatory-read", "ps-d10-rows", "/rows/1"],
  ["cli.audit.destination-label", "ps-e-revert-rows", "/rows/1"],
  ["cli.audit.row-profile-by-name", "ps-f-old-id-rows", "/rows/0"],
];
const spanSteps = [
  "ps-a-span",
  "ps-b-span",
  "ps-c-span",
  "ps-d-span",
  "ps-g-span",
];

it("holds candidate 15 to the literal each retired witness named as its `candidate`", () => {
  expect(heldByTheCandidate.length).toBe(17);
  const entries = (step: string) => {
    const found = scenario.steps.find(({ id }) => id === step);
    if (!found) throw new Error(`step ${step} is missing`);
    return found.expect;
  };
  for (const [row, step, path, value] of heldByTheCandidate) {
    const entry = entries(step).find((expected) => expected.path === path);
    expect(entry, `${row} ${step} ${path}`).toBeDefined();
    expect(entry && "value" in entry ? entry.value : undefined).toEqual(value);
  }
});

it("adds nothing where the retired witnesses said candidate 15 filed no row", () => {
  expect(absentOnTheCandidate.length).toBe(6);
  for (const [row, step, path] of absentOnTheCandidate) {
    const found = scenario.steps.find(({ id }) => id === step);
    expect(found, `${row} ${step}`).toBeDefined();
    // Neither the row nor anything under it is stated: the rewrite's extra row is judged by the Oracle's
    // `refusal-row` rule, not by a literal.
    expect(
      found?.expect.filter(
        (expected) =>
          expected.path === path || expected.path.startsWith(`${path}/`),
      ),
      `${row} ${step} ${path}`,
    ).toEqual([]);
  }
  // The five operation counts that the span steps stated are retired with the steps.
  const ids = scenario.steps.map(({ id }) => id);
  for (const id of spanSteps) expect(ids).not.toContain(id);
});

it("retires the five audit rows: no Ledger row, spec, evidence key or witness is left", () => {
  const root = new URL("../../", import.meta.url).pathname;
  const sheet = readFileSync(
    join(root, "harness/ledger/data/contract-rulings.tsv"),
    "utf8",
  );
  expect(
    sheet.split("\n").filter((line) => line.startsWith("cli.audit.")),
  ).toEqual([]);
  const evidence = readFileSync(
    join(root, "harness/ledger/evidence.json"),
    "utf8",
  );
  expect(evidence).not.toContain("cli.audit.");
  expect(
    existsSync(join(root, "harness/ledger/witness-specs-profile-scope.ts")),
  ).toBe(false);
  const specs = readFileSync(
    join(root, "harness/ledger/witness-specs.ts"),
    "utf8",
  );
  expect(specs).not.toContain("witness-specs-profile-scope");
  expect(specs).not.toContain("profileScopeSpecs");
  expect(
    (scenario.differences ?? []).filter(({ row }) =>
      row.startsWith("cli.audit."),
    ),
  ).toEqual([]);
});

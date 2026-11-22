import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  witnessHasEvidence,
  witnessSpecProblem,
} from "../ledger/witness-specs.ts";
import { m63Capture, m63Normalization } from "../src/oracle-m63.ts";
import {
  isM63Scenario,
  m63CliPlan,
  m63CliPlans,
  m63CliScenarios,
  matchesM63Step,
} from "../src/oracle-m63-steps.ts";
import type { ScenarioStep } from "../src/scenario.ts";
import { JsonPointer } from "../src/scenario-pointer.ts";

const pointer = Schema.decodeUnknownSync(JsonPointer);

function step(name: string, change: Partial<ScenarioStep> = {}): ScenarioStep {
  const plan = m63CliPlan(name);
  if (!plan) throw new Error(name);
  const bindings = plan.argv.flatMap((word, index) =>
    word === null
      ? [
          {
            inputPath: pointer(`/argv/${index}`),
            step: "earlier",
            path: pointer("/body/id"),
          },
        ]
      : [],
  );
  return {
    id: name,
    surface: "cli",
    input: {
      argv: plan.argv,
      output: plan.output,
      ...(plan.stamp && { m63: { stamp: "updated_at" } }),
    },
    expect: [],
    ...(bindings.length > 0 && { bindings }),
    ...change,
  } as never;
}

it("plans every CLI step once, as a command with its id or number left to a binding", () => {
  expect(m63CliPlans).toHaveLength(94);
  expect(new Set(m63CliPlans.map(({ id }) => id)).size).toBe(94);
  for (const plan of m63CliPlans) {
    expect(matchesM63Step(step(plan.id))).toBe(true);
    expect(plan.argv.slice(-2)).toEqual(
      plan.output === "json"
        ? ["--format", "json"]
        : expect.not.arrayContaining(["--format"]),
    );
  }
  expect(m63CliPlan("move-mover")).toEqual({
    id: "move-mover",
    output: "json",
    argv: [
      "move",
      null,
      "--to",
      "m63-b",
      "--profile",
      "m63-a",
      "--credential-profile",
      "m63-owner",
      "--format",
      "json",
    ],
  });
  expect(m63CliPlan("force-no-credential")?.argv).toEqual([
    "rm",
    null,
    "--force",
    "--profile",
    "m63-a",
    "--credential-profile",
    "m63-missing",
    "--expected-version",
    "3",
    "--format",
    "json",
  ]);
  expect(m63CliPlan("move-md")?.output).toBe("bytes");
  expect(m63CliScenarios).toEqual([
    "cli-rm-force",
    "cli-m63-transfer",
    "cli-rm-force-snapshots",
    "cli-profile-scope",
  ]);
  for (const id of m63CliScenarios) expect(isM63Scenario(id)).toBe(true);
  expect(isM63Scenario("cli-m54-set-recurrence")).toBe(false);
});

it("refuses a CLI step that is not exactly its plan", () => {
  const base = step("move-mover");
  const words = [...(base.input as { argv: (string | null)[] }).argv];
  const argv = (...next: (string | null)[]) => ({
    ...base,
    input: { argv: next, output: "json" },
  });
  expect(matchesM63Step(argv(...words.filter((_, i) => i !== 2)))).toBe(false);
  expect(
    matchesM63Step(argv(...words.map((w, i) => (i === 3 ? "m63-a" : w)))),
  ).toBe(false);
  expect(matchesM63Step(argv(...words, "--dry-run"))).toBe(false);
  // The id slot must stay empty for its binding.
  expect(
    matchesM63Step(argv(...words.map((w, i) => (i === 1 ? "some-id" : w)))),
  ).toBe(false);
  expect(
    matchesM63Step({ ...base, input: { argv: [], output: "json" } } as never),
  ).toBe(false);
  expect(
    matchesM63Step({
      ...base,
      input: { ...(base.input as object), output: "bytes" },
    } as never),
  ).toBe(false);
  // A binding on a fixed word, on the output, or on the whole input changes the command.
  for (const inputPath of ["/argv/2", "/argv/0", "/output", "/argv/0/x", ""])
    expect(
      matchesM63Step({
        ...base,
        bindings: [{ inputPath, step: "earlier", path: "/body/id" }],
      } as never),
    ).toBe(false);
  expect(matchesM63Step({ ...base, id: "move-unknown" })).toBe(false);
  expect(matchesM63Step({ ...base, surface: "http" } as never)).toBe(false);
  // A step with no id slot takes no binding.
  expect(
    matchesM63Step({
      ...step("move-nothing-selected"),
      bindings: [{ inputPath: "/argv/1", step: "earlier", path: "/body/id" }],
    } as never),
  ).toBe(false);
});

const kinds = (name: string, path: string) => ({
  capture: m63Capture(step(name), path)?.kind,
  normalize: m63Normalization(step(name), path)?.kind,
});

it("lets a planned CLI step normalize or capture only its own ids, instants and attachment paths", () => {
  expect(kinds("move-mover", "/output/value/generated_at")).toEqual({
    capture: "instant",
    normalize: "instant",
  });
  expect(kinds("copy-related", "/output/value/results/0/target_id")).toEqual({
    capture: "uuid",
    normalize: "uuid",
  });
  expect(kinds("copy-related", "/output/value/results/0/source_id")).toEqual({
    capture: "uuid",
    normalize: "uuid",
  });
  expect(
    kinds("move-stale", "/output/value/details/latest/created_at"),
  ).toEqual({ capture: "instant", normalize: "instant" });
  expect(
    kinds("copy-series", "/output/value/details/latest/occurrence/series_id"),
  ).toEqual({ capture: "uuid", normalize: "uuid" });
  expect(kinds("revert-att", "/output/value/task/id")).toEqual({
    capture: "uuid",
    normalize: "uuid",
  });
  expect(
    kinds("revert-att-stale", "/output/value/details/latest/attachments/0/path")
      .capture,
  ).toBe("path");
  // Everything else is literal: positions, Versions, outcomes, messages, exit codes.
  for (const path of [
    "/exitCode",
    "/signal",
    "/output/kind",
    "/output/value/operation_position/seq",
    "/output/value/operation_position/generation",
    "/output/value/results/0/outcome",
    "/output/value/results/0/current_version",
    "/output/value/code",
    "/output/value/message",
    "/output/value/details/latest/version",
    "/output/value/details/latest/attachments/0/label",
    "/output/stderr/data",
    "/body/id",
  ])
    expect(kinds("move-mover", path)).toEqual({
      capture: undefined,
      normalize: undefined,
    });
  // A path value outside a list of attachments is not a path.
  expect(
    kinds("revert-att", "/output/value/task/path").capture,
  ).toBeUndefined();
  // Text output has no volatile leaf: its ids are bound parts. A text plan gets
  // none of the JSON rules either, even on a path that looks like JSON.
  for (const path of [
    "/output/stdout/data",
    "/output/stderr/data",
    "/output/value/generated_at",
    "/output/value/results/0/target_id",
    "/output/value/task/created_at",
  ])
    for (const name of ["move-md", "copy-stale-md", "force-live-stale-md"])
      expect(kinds(name, path)).toEqual({
        capture: undefined,
        normalize: undefined,
      });
  // A JSON plan's rules read only under /output/value.
  for (const path of [
    "/output/stderr/generated_at",
    "/output/kind/id",
    "/output/other/created_at",
    "/body/x/id",
    "/signal/target_id",
    "/exitCode/updated_at",
  ])
    expect(kinds("move-mover", path)).toEqual({
      capture: undefined,
      normalize: undefined,
    });
  // An HTTP step that shares an id with a CLI plan (move-mover is both) takes the HTTP rules.
  const http = m63Capture(
    {
      id: "move-mover",
      surface: "http",
      input: {
        kind: "request",
        method: "POST",
        segments: ["profiles", "m63-a", "tasks", null, "move"],
        bearer: "owner",
      },
      expect: [],
      bindings: [
        { inputPath: "/segments/3", step: "create-mover", path: "/body/id" },
      ],
    } as never,
    "/body/id",
  );
  expect(http?.kind).toBe("uuid");
  expect(
    m63Capture(
      {
        id: "move-mover",
        surface: "http",
        input: {
          kind: "request",
          method: "POST",
          segments: ["profiles", "m63-a", "tasks", null, "move"],
          bearer: "owner",
        },
        expect: [],
        bindings: [
          { inputPath: "/segments/3", step: "create-mover", path: "/body/id" },
        ],
      } as never,
      "/output/value/generated_at",
    ),
  ).toBeUndefined();
  // A step that is not exactly its plan gets no rule.
  expect(
    m63Capture(
      step("move-mover", {
        bindings: [
          {
            inputPath: pointer("/argv/2"),
            step: "earlier",
            path: pointer("/x"),
          },
        ],
      }),
      "/output/value/generated_at",
    ),
  ).toBeUndefined();
});

const none = { kind: "missing" } as const;
const value = (number: number) => ({ kind: "value", value: number }) as const;
const ruling = "decisions.md#one Task Version on the wire";
function cli(argv: readonly (string | null)[], exit: number): ScenarioStep {
  return {
    id: "arm",
    surface: "cli",
    input: { argv, output: "json" },
    expect: [{ path: pointer("/exitCode"), value: exit }],
    bindings: [
      {
        inputPath: pointer("/argv/1"),
        step: "earlier",
        path: pointer("/body/id"),
      },
    ],
  } as never;
}
type Observation = typeof none | ReturnType<typeof value>;
const witness = (
  row: string,
  path: string,
  candidate: Observation = none,
  rewrite: Observation = none,
) => ({
  row,
  ruling,
  step: "arm",
  path: pointer(path),
  candidate,
  rewrite,
});
/** The three fields the Ledger declares for a Task at `root`, with the literals it fixes. */
const fields = (row: string, root: string) => [
  witness(row, `${root}/entity_version`, value(1), none),
  witness(row, `${root}/row_version`, value(3), none),
  witness(row, `${root}/version`, none, value(3)),
];
const latest = "/output/value/details/latest";
const outside = "witness is outside the Ledger operation or pointer";

it.each([
  ["cli.task-error-version.revert.latest", "revert", latest],
  ["cli.task-version.move.details.latest", "move", latest],
  ["cli.task-version.copy.details.latest", "copy", latest],
  ["cli.task-error-version.rm.latest", "rm", latest],
  ["cli.task-version.revert.task", "revert", "/output/value/task"],
] as const)(
  "pins %s to its command and its Task pointer",
  (row, command, root) => {
    const own = cli([command, null], 4);
    for (const each of fields(row, root))
      expect(witnessSpecProblem(own, each)).toBeUndefined();
    const elsewhere = root === latest ? "/output/value/task" : latest;
    for (const each of fields(row, elsewhere))
      expect(witnessSpecProblem(own, each)).toBe(outside);
    const other = cli([command === "move" ? "copy" : "move", null], 4);
    for (const each of fields(row, root))
      expect(witnessSpecProblem(other, each)).toBe(outside);
    // The Ledger fixes the candidate's entity_version at 1 and the rewrite's as missing.
    expect(
      witnessSpecProblem(
        own,
        witness(row, `${root}/entity_version`, value(2), none),
      ),
    ).toBe("witness differs from the Ledger's fixed literals");
  },
);

function run(id: string, observed: unknown) {
  return { steps: [{ id, observed }], evidence: [] } as never;
}
const task = (fields: object) => ({ ...fields, id: "t", title: "x" });
const refused = (exit: number, latestTask: object) => ({
  exitCode: exit,
  output: { kind: "json", value: { details: { latest: latestTask } } },
});

it("accepts a refused Purge's Task at exit 4 and at exit 2, and nothing else", () => {
  const row = "cli.task-error-version.rm.latest";
  const [entity, rowVersion, version] = fields(row, latest) as [
    ReturnType<typeof witness>,
    ReturnType<typeof witness>,
    ReturnType<typeof witness>,
  ];
  for (const exit of [4, 2]) {
    const left = run(
      "arm",
      refused(exit, task({ entity_version: 1, row_version: 3 })),
    );
    const right = run("arm", refused(exit, task({ version: 3 })));
    for (const each of [entity, rowVersion, version])
      expect(witnessHasEvidence(each, left, right)).toBe(true);
    // A rename that also changes the value is not the declared difference.
    expect(
      witnessHasEvidence(
        version,
        left,
        run("arm", refused(exit, task({ version: 4 }))),
      ),
    ).toBe(false);
  }
  // Exit 3 is not a refusal that shows the Task.
  expect(
    witnessHasEvidence(
      version,
      run("arm", refused(3, task({ entity_version: 1, row_version: 3 }))),
      run("arm", refused(3, task({ version: 3 }))),
    ),
  ).toBe(false);
  // The two builds must have run the step at the same status.
  expect(
    witnessHasEvidence(
      version,
      run("arm", refused(4, task({ entity_version: 1, row_version: 3 }))),
      run("arm", refused(2, task({ version: 3 }))),
    ),
  ).toBe(false);
  // The other rows keep their single status: Edit's `latest` is read at exit 4 only.
  const edit = "cli.task-error-version.edit.latest";
  const editVersion = witness(edit, `${latest}/version`, none, value(3));
  expect(
    witnessHasEvidence(
      editVersion,
      run("arm", refused(4, task({ entity_version: 1, row_version: 3 }))),
      run("arm", refused(4, task({ version: 3 }))),
    ),
  ).toBe(true);
  for (const exit of [0, 2, 3])
    expect(
      witnessHasEvidence(
        editVersion,
        run("arm", refused(exit, task({ entity_version: 1, row_version: 3 }))),
        run("arm", refused(exit, task({ version: 3 }))),
      ),
    ).toBe(false);
});

const ok = (exit: number, taskFields: object) => ({
  exitCode: exit,
  output: { kind: "json", value: { task: taskFields } },
});

it.each([
  ["cli.task-error-version.revert.latest", latest, [4]],
  ["cli.task-version.move.details.latest", latest, [4]],
  ["cli.task-version.copy.details.latest", latest, [4]],
  ["cli.task-error-version.rm.latest", latest, [4, 2]],
  ["cli.task-version.revert.task", "/output/value/task", [0]],
] as const)("reads %s at its own exit status only", (row, root, accepted) => {
  const [, , version] = fields(row, root) as [
    unknown,
    unknown,
    ReturnType<typeof witness>,
  ];
  for (const exit of [0, 1, 2, 3, 4]) {
    const shape = root === latest ? refused : ok;
    expect(
      witnessHasEvidence(
        version,
        run("arm", shape(exit, task({ entity_version: 1, row_version: 3 }))),
        run("arm", shape(exit, task({ version: 3 }))),
      ),
    ).toBe((accepted as readonly number[]).includes(exit));
  }
});

it("plans a stamped Markdown step with its metadata and no other step with any", () => {
  const stamped = step("revert-restore-md");
  expect(m63CliPlan("revert-restore-md")).toMatchObject({
    output: "bytes",
    stamp: true,
  });
  expect(matchesM63Step(stamped)).toBe(true);
  const input = stamped.input as object;
  const withMeta = (m63: unknown) =>
    ({ ...stamped, input: { ...input, m63 } }) as never;
  // The stamp is required, exactly, and nothing rides with it.
  expect(
    matchesM63Step({
      ...stamped,
      input: { argv: (input as { argv: unknown }).argv, output: "bytes" },
    } as never),
  ).toBe(false);
  for (const m63 of [
    {},
    { stamp: "created_at" },
    { stamp: "updated_at", extra: 1 },
    "updated_at",
    null,
  ])
    expect(matchesM63Step(withMeta(m63))).toBe(false);
  // A plan without a stamp refuses the metadata, and a binding cannot reach it.
  const plain = step("move-md");
  expect(
    matchesM63Step({
      ...plain,
      input: { ...(plain.input as object), m63: { stamp: "updated_at" } },
    } as never),
  ).toBe(false);
  expect(
    matchesM63Step({
      ...stamped,
      bindings: [
        { inputPath: "/m63/stamp", step: "earlier", path: "/body/id" },
      ],
    } as never),
  ).toBe(false);
});

it("lets only a stamped step normalize or capture its updated_at beside the text", () => {
  expect(kinds("revert-restore-md", "/m63/stamp")).toEqual({
    capture: "instant",
    normalize: "instant",
  });
  for (const name of ["move-md", "copy-stale-md", "move-mover", "revert-att"])
    expect(kinds(name, "/m63/stamp")).toEqual({
      capture: undefined,
      normalize: undefined,
    });
  for (const path of [
    "/output/stdout/data",
    "/m63/other",
    "/m63/stamp/x",
    "/output/value/updated_at",
  ])
    expect(kinds("revert-restore-md", path)).toEqual({
      capture: undefined,
      normalize: undefined,
    });
});

const attachmentsRow = "cli.json.empty-attachments-key";
const emptyList = value([] as never) as never;
const taskPointer = "/output/value/task/attachments";
const detailsLatest = "/output/value/details/latest/attachments";
// Each measured step, its pointer, and who prints the empty list.
const measured = [
  ["edit-http-made", taskPointer, "rewrite"],
  ["revert-v2c", taskPointer, "candidate"],
  ["move-stale-cli", detailsLatest, "candidate"],
  ["copy-stale-cli", detailsLatest, "candidate"],
  ["revert-stale-cli", detailsLatest, "candidate"],
  ["force-cli-live", detailsLatest, "candidate"],
] as const;
const direction = (who: "candidate" | "rewrite") =>
  who === "candidate"
    ? { candidate: emptyList, rewrite: none }
    : { candidate: none, rewrite: emptyList };

it.each(measured)(
  "witnesses an empty attachments list at %s only at its pointer, in its direction",
  (name, path, who) => {
    const planned = step(name);
    const own = (pointerPath: string, side: "candidate" | "rewrite") => ({
      ...witness(attachmentsRow, pointerPath),
      step: name,
      ...direction(side),
    });
    expect(witnessSpecProblem(planned, own(path, who))).toBeUndefined();
    // The other direction, another pointer, and an unfixed literal are refused.
    expect(
      witnessSpecProblem(
        planned,
        own(path, who === "candidate" ? "rewrite" : "candidate"),
      ),
    ).toBe("witness differs from the Ledger's fixed literals");
    expect(
      witnessSpecProblem(
        planned,
        own(path === taskPointer ? detailsLatest : taskPointer, who),
      ),
    ).toBe(outside);
    expect(
      witnessSpecProblem(planned, {
        ...own(path, who),
        [who]: value(1 as never) as never,
      }),
    ).toBe("witness differs from the Ledger's fixed literals");
    // Any step that is not one of the measured ones is outside the row.
    expect(
      witnessSpecProblem(step("move-mover"), {
        ...own(path, who),
        step: "move-mover",
      }),
    ).toBe(outside);
    // So is the measured step with one more flag than its plan.
    expect(
      witnessSpecProblem(
        {
          ...planned,
          input: {
            ...(planned.input as { argv: string[] }),
            argv: [...(planned.input as { argv: string[] }).argv, "--dry-run"],
          },
        } as never,
        own(path, who),
      ),
    ).toBe(outside);
  },
);

it("records the rewrite's rule beside the measured steps in the row's own text", () => {
  const row = readFileSync(
    new URL("../ledger/data/contract-rulings.tsv", import.meta.url),
    "utf8",
  )
    .split("\n")
    .find((line) => line.startsWith(`${attachmentsRow}\t`));
  expect(row).toBeDefined();
  const cells = (row ?? "").split("\t");
  expect(cells.slice(0, 6)).toEqual([
    attachmentsRow,
    "cli",
    "packages/domain/src/presentation.ts:69",
    "cli-m63-transfer",
    "approved-difference",
    "decisions.md#CLI JSON, empty attachments key (asked by SURFACES, from bbc3bbd9)",
  ]);
  const proof = cells[7] ?? "";
  expect(proof).toContain("edit prints []");
  expect(proof).toContain("omit the key when the list is empty");
  for (const [name] of measured) expect(proof).toContain(name);
});

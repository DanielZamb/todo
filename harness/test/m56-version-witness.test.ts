import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { witnessSpecProblem } from "../ledger/witness-specs.ts";
import { type OracleBuild, runOracle } from "../src/index.ts";
import { m56ListArgv } from "../src/oracle-m56-reads.ts";
import type { ScenarioStep } from "../src/scenario.ts";
import { JsonPointer } from "../src/scenario-pointer.ts";

const pointer = Schema.decodeUnknownSync(JsonPointer);
const ruling = "decisions.md#one Task Version on the wire";
const outside = "witness is outside the Ledger operation or pointer";
const routing = [
  "--profile",
  "m56-cli",
  "--credential-profile",
  "m56-session",
  "--format",
];
const daily = "cli.task-version.review-daily.tasks.item";
const weekly = "cli.task-version.review-weekly.tasks.item";
const exportRow = "cli.task-version.export.tasks.item";
const listRow = "cli.task-version.list.tasks.item";

type Options = {
  readonly id?: string;
  readonly format?: "json" | "table" | "md";
  readonly output?: "json" | "bytes";
  readonly exit?: number | null;
  readonly count?: number | null;
  readonly argv?: readonly (string | null)[];
  readonly bindings?: ScenarioStep["bindings"];
};

function step(words: readonly string[], options: Options = {}): ScenarioStep {
  const format = options.format ?? "json";
  const exit = options.exit === undefined ? 0 : options.exit;
  const count = options.count === undefined ? 7 : options.count;
  return {
    id: options.id ?? "read",
    surface: "cli",
    input: {
      argv: options.argv ?? [...words, ...routing, format],
      output: options.output ?? (format === "json" ? "json" : "bytes"),
    },
    expect: [
      ...(exit === null ? [] : [{ path: pointer("/exitCode"), value: exit }]),
      ...(count === null
        ? []
        : [{ path: pointer("/output/value/tasks"), arrayLength: count }]),
    ],
    ...(options.bindings && { bindings: options.bindings }),
  };
}

const fields = ["entity_version", "row_version", "version"] as const;
function witness(row: string, id: string, path: string, field: string) {
  const value = { kind: "value", value: 1 } as const;
  const none = { kind: "missing" } as const;
  return {
    row,
    ruling,
    step: id,
    path: pointer(`${path}/${field}`),
    candidate: field === "version" ? none : value,
    rewrite: field === "version" ? value : none,
  } as const;
}
const problem = (
  row: string,
  read: ScenarioStep,
  path: string,
  field = "version",
) => witnessSpecProblem(read, witness(row, read.id, path, field));
const task = (index: number) => `/output/value/tasks/${index}`;

const reads = [
  [daily, ["review", "daily"], ["review", "weekly"]],
  [weekly, ["review", "weekly"], ["review", "daily"]],
  [exportRow, ["export"], ["review", "daily"]],
] as const;

it.each(reads)(
  "%s accepts every field of the seven Tasks it reads",
  (row, words) => {
    const read = step(words);
    for (let index = 0; index < 7; index++)
      for (const field of fields)
        expect(problem(row, read, task(index), field)).toBeUndefined();
  },
);

it.each(reads)(
  "%s refuses an index its Scenario does not read",
  (row, words) => {
    expect(problem(row, step(words), task(7))).toBe(outside);
    const three = step(words, { count: 3 });
    expect(problem(row, three, task(2))).toBeUndefined();
    expect(problem(row, three, task(3))).toBe(outside);
    expect(problem(row, step(words, { count: null }), task(0))).toBe(outside);
    for (const path of ["/output/value/task", "/output/value", `${task(0)}/x`])
      expect(problem(row, step(words), path)).toBe(outside);
  },
);

it.each(reads)("%s refuses the other commands", (row, words, other) => {
  for (const command of [
    other,
    ["list"],
    ["show"],
    ["review"],
    ["export", "extra"].slice(0, words[0] === "export" ? 0 : 1),
  ])
    if (command.length > 0 && command.join(" ") !== words.join(" "))
      expect(problem(row, step(command), task(0))).toBe(outside);
});

it.each(reads)("%s refuses the table and Markdown formats", (row, words) => {
  expect(problem(row, step(words, { format: "table" }), task(0))).toBe(outside);
  expect(problem(row, step(words, { format: "md" }), task(0))).toBe(outside);
});

it.each(reads)(
  "%s refuses any step that does not expect exit 0",
  (row, words) => {
    expect(problem(row, step(words, { exit: 2 }), task(0))).toBe(outside);
    expect(problem(row, step(words, { exit: null }), task(0))).toBe(outside);
  },
);

it.each(reads)(
  "%s refuses a bound command word or bound argv",
  (row, words) => {
    for (const inputPath of ["/argv", "/argv/0", "/argv/1", "/output"]) {
      if (inputPath === "/argv/1" && words.length < 2) continue;
      const bindings = [
        {
          inputPath: pointer(inputPath),
          step: "earlier",
          path: pointer("/x"),
        },
      ];
      expect(problem(row, step(words, { bindings }), task(0))).toBe(outside);
    }
  },
);

it("lets each Version row witness only its own command", () => {
  const dailyStep = step(["review", "daily"]);
  expect(problem(weekly, dailyStep, task(0))).toBe(outside);
  expect(problem(exportRow, dailyStep, task(0))).toBe(outside);
  expect(problem(daily, step(["review", "weekly"]), task(0))).toBe(outside);
  expect(problem(daily, step(["export"]), task(0))).toBe(outside);
  expect(problem(listRow, step(["review", "daily"]), task(0))).toBe(outside);
});

const list = (options: Options = {}) =>
  step(["list"], { id: "pre-list", argv: m56ListArgv, ...options });

it("adds List indices 2 to 6 only for the two M5-6 seven-Task JSON reads", () => {
  for (const id of ["pre-list", "post-list"])
    for (let index = 0; index < 7; index++)
      for (const field of fields)
        expect(
          problem(listRow, list({ id }), task(index), field),
        ).toBeUndefined();
  expect(problem(listRow, list(), task(7))).toBe(outside);
});

it("keeps the existing List arm: any List read witnesses indices 0 and 1 and refuses index 2", () => {
  const other = step(["list"], { id: "unicode", count: 2 });
  for (const field of fields) {
    expect(problem(listRow, other, task(0), field)).toBeUndefined();
    expect(problem(listRow, other, task(1), field)).toBeUndefined();
  }
  expect(problem(listRow, other, task(2))).toBe(outside);
});

it("refuses a seven-Task List with another id, argv, format or expectation", () => {
  expect(problem(listRow, list({ id: "mid-list" }), task(2))).toBe(outside);
  expect(problem(listRow, list({ id: "pre-list-2" }), task(2))).toBe(outside);
  const rerouted = [...m56ListArgv.slice(0, -1), "table"];
  expect(
    problem(listRow, list({ argv: rerouted, format: "table" }), task(2)),
  ).toBe(outside);
  expect(
    problem(
      listRow,
      list({ argv: [...m56ListArgv, "--status", "open"] }),
      task(2),
    ),
  ).toBe(outside);
  expect(
    problem(
      listRow,
      list({ argv: ["list", "--profile", "other", ...m56ListArgv.slice(3)] }),
      task(2),
    ),
  ).toBe(outside);
  expect(problem(listRow, { ...list(), surface: "http" }, task(2))).toBe(
    outside,
  );
  expect(problem(listRow, list({ output: "bytes" }), task(2))).toBe(outside);
  expect(problem(listRow, list({ exit: 2 }), task(2))).toBe(outside);
  expect(problem(listRow, list({ exit: null }), task(2))).toBe(outside);
  expect(problem(listRow, list({ count: 6 }), task(2))).toBe(outside);
  expect(problem(listRow, list({ count: 8 }), task(2))).toBe(outside);
  expect(problem(listRow, list({ count: null }), task(2))).toBe(outside);
  const bindings = [
    { inputPath: pointer("/argv/1"), step: "earlier", path: pointer("/x") },
  ];
  expect(problem(listRow, list({ bindings }), task(2))).toBe(outside);
});

function build(source: string, tasks: Schema.Json): OracleBuild<object> {
  return {
    identity: { kind: "fixture", source },
    withSession: (use) => use({}),
    drivers: {
      cli: async () => ({
        exitCode: 0,
        output: { kind: "json", value: { tasks } },
      }),
    },
  };
}

function versionRun(rewriteVersion: number) {
  const read = step(["review", "daily"], { id: "review-daily-json", count: 2 });
  const witnesses = [1, 2].flatMap((value, index) =>
    fields.map((field) => ({
      ...witness(daily, read.id, task(index), field),
      candidate:
        field === "version"
          ? ({ kind: "missing" } as const)
          : field === "entity_version"
            ? ({ kind: "value", value: 1 } as const)
            : ({ kind: "value", value } as const),
      rewrite:
        field === "version"
          ? ({ kind: "value", value } as const)
          : ({ kind: "missing" } as const),
    })),
  );
  return runOracle(
    {
      id: "m56-version-witness",
      steps: [read],
      normalize: [],
      differences: witnesses,
    },
    {
      candidate: build("candidate", [
        { entity_version: 1, row_version: 1 },
        { entity_version: 1, row_version: 2 },
      ]),
      rewrite: build("rewrite", [{ version: 1 }, { version: rewriteVersion }]),
    },
  );
}

it("matches six literal Version witnesses on two Review Tasks and refuses a drifted Version", async () => {
  const matched = await versionRun(2);
  expect(matched.kind).toBe("matched");
  expect(matched.differences.map(({ kind }) => kind)).toEqual(
    Array(6).fill("ledger"),
  );
  const drifted = await versionRun(3);
  expect(drifted.kind).toBe("different");
  expect(drifted.unwitnessed.length).toBeGreaterThan(0);
});

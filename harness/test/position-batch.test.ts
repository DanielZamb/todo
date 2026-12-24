import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import {
  missingInputs,
  runBatch,
  type Spawner,
  type SpawnResult,
  spawnToFiles,
  stdoutKind,
} from "../src/position-batch.ts";
import { recipes } from "../src/position-recipes.ts";
import {
  commandFor,
  type RunContext,
  type Runner,
  type RunnerKind,
  runnerKinds,
  runners,
} from "../src/position-runners.ts";
import { listPositionScenarios } from "../src/position-scenarios.ts";
import { withScratch } from "../src/scratch.ts";
import { hasPosixTools } from "./support/platform.ts";

const context: RunContext = {
  repo: "/repo",
  candidate: "/builds/c15",
  rewrite: "/builds/rw",
  receipt: "/builds/rw/receipt.json",
  source: "1111111111111111111111111111111111111111",
  contract: "c1905f20",
};
const sha = (bytes: string) => createHash("sha256").update(bytes).digest("hex");

/** Every Scenario of the position list has a live runner assigned. */
const withoutRunner: string[] = [];
/** Tokens alone: a provisioning recipe and the generic recipe runner. */
const withRecipe = [
  "http-m54-series-occurrences",
  "http-m61-attachments",
  "http-m62-batch-edit",
  "http-m62-import",
  "m7-9-missing-targets",
  "m7-9-refused-delete",
];

it("has a runner entry for every Scenario of the position list, and only for those", () => {
  const listed = listPositionScenarios().map(({ scenario }) => scenario);
  expect([...runners.keys()].sort()).toEqual([...listed].sort());
  expect(
    [...runners]
      .filter(([, runner]) => runner.kind === "none")
      .map(([id]) => id)
      .sort(),
  ).toEqual(withoutRunner);
  for (const [, runner] of runners)
    if (runner.kind === "none")
      expect(runner.reason.length).toBeGreaterThan(60);
  const kinds = new Map<string, string[]>();
  for (const [id, runner] of runners)
    kinds.set(runner.kind, [...(kinds.get(runner.kind) ?? []), id]);
  expect(
    Object.fromEntries([...kinds].map(([kind, ids]) => [kind, ids.length])),
  ).toEqual({
    "m53-cli-activation": 1,
    "m54-pair": 1,
    "m56-pair": 1,
    "m63-oracle": 10,
    "recipe-oracle": 6,
    "rewrite-oracle": 2,
    "search-oracle": 1,
    "seeded-oracle": 2,
  });
});

it("maps a Scenario to the recipe runner exactly when it has a recipe", () => {
  const mapped = [...runners]
    .filter(([, runner]) => runner.kind === "recipe-oracle")
    .map(([id]) => id)
    .sort();
  expect(mapped).toEqual(withRecipe);
  // http-m53-quick-add is a standalone positionless HTTP recipe run directly via recipe-oracle.ts.
  expect(
    [...recipes.keys()].filter((id) => id !== "http-m53-quick-add").sort(),
  ).toEqual(withRecipe);
});

it("maps http-m51 and http-m55 to the seeded-oracle runner (P3 4768cbde)", () => {
  expect(runners.get("http-m51-catalog-views-ordinary")).toEqual({
    kind: "seeded-oracle",
  });
  expect(runners.get("http-m55-dependencies")).toEqual({
    kind: "seeded-oracle",
  });
});

it("builds each runner's command line as that runner takes it", () => {
  const out = "/batch/x";
  expect(commandFor("m63-oracle", "http-m63-transfer", context, out)).toEqual({
    unit: "http-m63-transfer",
    scenarios: ["http-m63-transfer"],
    kind: "m63-oracle",
    argv: [
      "bun",
      "/repo/harness/scripts/m63-oracle.ts",
      "/builds/c15",
      "/builds/rw",
      "/builds/rw/receipt.json",
      "/repo/harness/scenarios/http-m63-transfer.json",
      out,
    ],
    evidence: out,
    resultFiles: ["http-m63-transfer.json"],
  });
  expect(
    commandFor("m53-cli-activation", "cli-m53-quick-add", context, out).argv,
  ).toEqual([
    "pnpm",
    "--dir",
    "/repo",
    "exec",
    "bun",
    "harness/scripts/m53-cli-activation.ts",
    "/builds/c15",
    "/builds/rw",
    context.source,
    context.source,
    "c1905f20",
  ]);
  const both = commandFor("rewrite-oracle", "m2-9-task-core", context, out);
  expect(both.unit).toBe("rewrite-oracle");
  expect(both.scenarios).toEqual(["m4-2-cli-task-versions", "m2-9-task-core"]);
  expect(both.argv).toEqual([
    "pnpm",
    "--dir",
    "/repo",
    "exec",
    "bun",
    "harness/scripts/rewrite-oracle.ts",
    "/builds/c15",
    "/builds/rw",
    "/builds/rw/receipt.json",
    out,
  ]);
  expect(both.resultFiles).toEqual([
    "m4-2-cli-task-versions.json",
    "m2-9-task-core.json",
  ]);
  expect(
    commandFor("search-oracle", "m52-cli-legacy-search", context, out).argv,
  ).toEqual([
    "pnpm",
    "--dir",
    "/repo",
    "exec",
    "bun",
    "apps/cli/test/packaged/search-oracle.ts",
    "/builds/c15",
    "/builds/rw",
    context.source,
    "/repo/harness/scenarios/m52-cli-legacy-search.json",
  ]);
  expect(
    commandFor("m54-pair", "cli-m54-set-recurrence", context, out).argv,
  ).toEqual([
    "bun",
    "/repo/harness/scripts/m54-pair.ts",
    "pair",
    "/builds/rw",
    "/builds/rw/receipt.json",
    "/builds/c15",
    "/repo/harness/scenarios/cli-m54-set-recurrence.json",
  ]);
  expect(commandFor("recipe-oracle", "http-m62-import", context, out)).toEqual({
    unit: "http-m62-import",
    scenarios: ["http-m62-import"],
    kind: "recipe-oracle",
    argv: [
      "bun",
      "/repo/harness/scripts/recipe-oracle.ts",
      "/builds/c15",
      "/builds/rw",
      "/builds/rw/receipt.json",
      "/repo/harness/scenarios/http-m62-import.json",
      out,
    ],
    evidence: out,
    resultFiles: ["http-m62-import.json"],
  });
  const m56 = commandFor(
    "m56-pair",
    "cli-m56-review-export-obsidian",
    context,
    out,
  );
  expect(m56.argv).toEqual([
    "bun",
    "/repo/harness/scripts/m56-pair.ts",
    "/builds/c15",
    "/builds/rw",
    out,
  ]);
  expect(m56.resultFiles).toEqual(["oracle-result.json"]);
  for (const scenario of [
    "http-m51-catalog-views-ordinary",
    "http-m55-dependencies",
  ]) {
    expect(commandFor("seeded-oracle", scenario, context, out)).toEqual({
      unit: scenario,
      scenarios: [scenario],
      kind: "seeded-oracle",
      argv: [
        "bun",
        "/repo/harness/scripts/m51-m55-seeded-oracle.ts",
        "/builds/c15",
        "/builds/rw",
        "/builds/rw/receipt.json",
        `/repo/harness/scenarios/${scenario}.json`,
        out,
      ],
      evidence: out,
      resultFiles: [`${scenario}.json`],
    });
  }
});

it("names only runner scripts that exist in this checkout", () => {
  const repo = fileURLToPath(new URL("../..", import.meta.url)).replace(
    /[\\/]$/u,
    "",
  );
  const real: RunContext = { ...context, repo };
  expect([...runnerKinds].sort()).toEqual([
    "m53-cli-activation",
    "m54-pair",
    "m56-pair",
    "m63-oracle",
    "recipe-oracle",
    "rewrite-oracle",
    "search-oracle",
    "seeded-oracle",
  ]);
  for (const kind of runnerKinds) {
    const script = commandFor(kind, "x", real, "/batch/x").argv.find((part) =>
      part.endsWith(".ts"),
    );
    expect(script).toBeDefined();
    expect(existsSync(resolve(repo, script ?? ""))).toBe(true);
  }
});

it("keeps m54-pair.ts's pinned Scenario sha256 equal to cli-m54-set-recurrence.json", () => {
  const repo = fileURLToPath(new URL("../..", import.meta.url)).replace(
    /[\\/]$/u,
    "",
  );
  const runner = readFileSync(
    join(repo, "harness/scripts/m54-pair.ts"),
    "utf8",
  );
  const match = runner.match(
    /verifyDigest\(\s*resolve\(scenarioFile\),\s*"([0-9a-f]{64})",?\s*\)/u,
  );
  expect(
    match?.[1],
    "verifyDigest literal in harness/scripts/m54-pair.ts",
  ).toBe(
    createHash("sha256")
      .update(
        readFileSync(
          join(repo, "harness/scenarios/cli-m54-set-recurrence.json"),
        ),
      )
      .digest("hex"),
  );
});

it("keeps search-oracle.ts's pinned Scenario sha256 equal to m52-cli-legacy-search.json", () => {
  const repo = fileURLToPath(new URL("../..", import.meta.url)).replace(
    /[\\/]$/u,
    "",
  );
  const runner = readFileSync(
    join(repo, "apps/cli/test/packaged/search-oracle.ts"),
    "utf8",
  );
  const match = runner.match(
    /createHash\("sha256"\)\.update\(scenarioBytes\)\.digest\("hex"\),\s*"([0-9a-f]{64})",?\s*\)/u,
  );
  expect(
    match?.[1],
    "pinned Scenario sha256 literal in apps/cli/test/packaged/search-oracle.ts",
  ).toBe(
    createHash("sha256")
      .update(
        readFileSync(
          join(repo, "harness/scenarios/m52-cli-legacy-search.json"),
        ),
      )
      .digest("hex"),
  );
});

it("yields to delay while waiting for ready stdout in search-oracle, m53-cli-activation, and m54-pair", () => {
  const repo = fileURLToPath(new URL("../..", import.meta.url)).replace(
    /[\\/]$/u,
    "",
  );
  const collapse = (text: string) => text.replace(/\s+/gu, " ").trim();
  for (const relative of [
    "apps/cli/test/packaged/search-oracle.ts",
    "harness/scripts/m53-cli-activation.ts",
    "harness/scripts/m54-pair.ts",
  ]) {
    const source = readFileSync(join(repo, relative), "utf8");
    const loop = source.match(
      /while\s*\(([^;]*?\.stdout\.includes\('"state":"ready"'\))\s*\)\s*\{([\s\S]*?await delay\(40,[\s\S]*?;)\s*\}/u,
    );
    expect(loop, `ready-wait loop in ${relative}`).not.toBeNull();
    const whileCondition = collapse(loop?.[1] ?? "");
    const body = loop?.[2] ?? "";
    const guard = body.match(/if\s*\(([^;]*?)\)\s*await delay\(40,/u);
    expect(guard, `delay guard in ${relative}`).not.toBeNull();
    const ifCondition = collapse(guard?.[1] ?? "");
    expect(
      ifCondition,
      `delay guard must match while condition in ${relative}`,
    ).toBe(whileCondition);
    expect(ifCondition).toContain(`.stdout.includes('"state":"ready"')`);
  }
});

const every = new Set([
  "/builds/c15/todo",
  "/builds/c15/todo-server",
  "/builds/rw/todo",
  "/builds/rw/todo-server",
  "/builds/rw/libtodo-sqlite3.dylib",
  "/builds/rw/receipt.json",
  "/builds/c15/receipt.json",
]);

it("names the build files a batch needs and which are missing, the candidate's receipt only for the runner that reads it", () => {
  const have =
    (...without: string[]) =>
    (path: string) =>
      every.has(path) && !without.includes(path);
  const oracle = new Set<RunnerKind>(["rewrite-oracle", "m63-oracle"]);
  const plain = new Set<RunnerKind>(["m63-oracle", "m54-pair"]);
  expect(missingInputs(oracle, context, have())).toEqual([]);
  expect(missingInputs(plain, context, have())).toEqual([]);
  expect(
    missingInputs(oracle, context, have("/builds/c15/receipt.json")),
  ).toEqual(["/builds/c15/receipt.json"]);
  // Only rewrite-oracle.ts reads the candidate's receipt: the others run without one.
  expect(
    missingInputs(plain, context, have("/builds/c15/receipt.json")),
  ).toEqual([]);
  for (const path of [
    "/builds/c15/todo",
    "/builds/c15/todo-server",
    "/builds/rw/todo",
    "/builds/rw/todo-server",
    "/builds/rw/libtodo-sqlite3.dylib",
    "/builds/rw/receipt.json",
  ])
    expect(missingInputs(plain, context, have(path))).toEqual([path]);
  expect(missingInputs(plain, context, () => false)).toHaveLength(6);
  expect(missingInputs(oracle, context, () => false)).toHaveLength(7);
});

it("refuses to start, before it makes a folder or runs a child, when a build file is missing", () =>
  withScratch("position-batch", async (root) => {
    const calls: string[] = [];
    for (const dry of [false, true]) {
      const folder = join(root, dry ? "dry" : "real");
      await expect(
        runBatch({
          scenarios: names,
          runners: small,
          context,
          exists: (path) =>
            path !== "/builds/c15/receipt.json" && every.has(path),
          folder,
          dry,
          spawn: fakeSpawner(() => undefined, calls),
        }),
      ).rejects.toThrow("Refusing to start: missing /builds/c15/receipt.json");
      expect(existsSync(folder)).toBe(false);
    }
    expect(calls).toEqual([]);
    // Narrowed to Scenarios that do not need the receipt, the same builds are fine.
    const exit = await runBatch({
      scenarios: names,
      runners: small,
      context,
      exists: (path) => path !== "/builds/c15/receipt.json" && every.has(path),
      folder: join(root, "narrow"),
      only: ["http-a"],
      spawn: fakeSpawner(() => undefined, calls),
      now: clock(),
    });
    expect([exit.code, calls]).toEqual([0, ["http-a"]]);
    // A list of Scenarios with no runner at all needs no build.
    const none = await runBatch({
      scenarios: [{ scenario: "http-d" }],
      runners: small,
      context,
      exists: () => false,
      folder: join(root, "none"),
      allowMissing: true,
      spawn: fakeSpawner(() => undefined, calls),
      now: clock(),
    });
    expect(none.code).toBe(0);
  }));

it("prints and journals the method counts a unit's result carries, and totals them in the summary; a result without them adds none", () =>
  withScratch("position-batch", async (root) => {
    const folder = join(root, "batch");
    const printed: string[] = [];
    const exit = await runBatch({
      scenarios: names,
      runners: small,
      context,
      exists: () => true,
      folder,
      allowMissing: true,
      spawn: fakeSpawner(
        (unit) =>
          unit === "http-a"
            ? { methodCounts: { "position-order": 3 } }
            : unit === "http-c"
              ? { methodCounts: { "position-order": 2, "clock-tie": 1 } }
              : undefined,
        [],
      ),
      now: clock(),
      print: (line) => printed.push(line),
    });
    // A method difference never changes a verdict.
    expect(exit.code).toBe(0);
    expect(exit.records.map(({ verdict }) => verdict)).toEqual([
      "matched",
      "matched",
      "matched",
      "matched",
      "no-runner",
    ]);
    expect(exit.records.map(({ methodCounts }) => methodCounts)).toEqual([
      { "position-order": 3, "refusal-row": 0, "clock-tie": 0 },
      undefined,
      undefined,
      { "position-order": 2, "refusal-row": 0, "clock-tie": 1 },
      undefined,
    ]);
    expect(printed).toContain(
      "matched\thttp-a\t12.3s\tmethod: position-order 3",
    );
    expect(printed).toContain(
      "matched\thttp-c\t12.3s\tmethod: position-order 2, clock-tie 1",
    );
    expect(printed).toContain("matched\thttp-b\t12.3s");
    const summary = JSON.parse(
      readFileSync(join(folder, "summary.json"), "utf8"),
    );
    expect(summary.methodCounts).toEqual({
      "position-order": 5,
      "refusal-row": 0,
      "clock-tie": 1,
    });
    expect(summary.records[0].methodCounts).toEqual({
      "position-order": 3,
      "refusal-row": 0,
      "clock-tie": 0,
    });
    expect(summary.records[1].methodCounts).toBeUndefined();
    const journal = readFileSync(join(folder, "position-batch.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { methodCounts?: unknown });
    expect(journal[0]?.methodCounts).toEqual({
      "position-order": 3,
      "refusal-row": 0,
      "clock-tie": 0,
    });
    expect(journal[1]?.methodCounts).toBeUndefined();
  }));

it("prints, journals and totals the refusals no audit read could judge, 0 included for a result with audit reads, and nothing for a result without", () =>
  withScratch("position-batch", async (root) => {
    const folder = join(root, "batch");
    const printed: string[] = [];
    const exit = await runBatch({
      scenarios: names,
      runners: small,
      context,
      exists: () => true,
      folder,
      allowMissing: true,
      spawn: fakeSpawner(
        (unit) =>
          unit === "http-a"
            ? { unjudged: { candidate: 2, rewrite: 1 } }
            : unit === "http-c"
              ? { unjudged: { candidate: 0, rewrite: 0 } }
              : undefined,
        [],
      ),
      now: clock(),
      print: (line) => printed.push(line),
    });
    // A refusal no read could judge never changes a verdict.
    expect(exit.code).toBe(0);
    expect(
      exit.records.map(({ unjudgedRefusals }) => unjudgedRefusals),
    ).toEqual([
      { candidate: 2, rewrite: 1 },
      undefined,
      undefined,
      { candidate: 0, rewrite: 0 },
      undefined,
    ]);
    expect(printed).toContain(
      "matched\thttp-a\t12.3s\tunjudged refusals: candidate 2, rewrite 1",
    );
    expect(printed).toContain(
      "matched\thttp-c\t12.3s\tunjudged refusals: candidate 0, rewrite 0",
    );
    expect(printed).toContain("matched\thttp-b\t12.3s");
    const summary = JSON.parse(
      readFileSync(join(folder, "summary.json"), "utf8"),
    );
    expect(summary.unjudgedRefusals).toEqual({ candidate: 2, rewrite: 1 });
    expect(summary.records[0].unjudgedRefusals).toEqual({
      candidate: 2,
      rewrite: 1,
    });
    expect(summary.records[1].unjudgedRefusals).toBeUndefined();
    const journal = readFileSync(join(folder, "position-batch.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { unjudgedRefusals?: unknown });
    expect(journal[0]?.unjudgedRefusals).toEqual({ candidate: 2, rewrite: 1 });
    expect(journal[1]?.unjudgedRefusals).toBeUndefined();
  }));

it("totals no unjudged refusals as 0 on each build when no result has audit reads", () =>
  withScratch("position-batch", async (root) => {
    const folder = join(root, "batch");
    const exit = await runBatch({
      scenarios: names,
      runners: small,
      context,
      exists: () => true,
      folder,
      allowMissing: true,
      spawn: fakeSpawner(() => undefined, []),
      now: clock(),
      print: () => undefined,
    });
    expect(exit.code).toBe(0);
    const summary = JSON.parse(
      readFileSync(join(folder, "summary.json"), "utf8"),
    );
    expect(summary.unjudgedRefusals).toEqual({ candidate: 0, rewrite: 0 });
  }));

it("reads the kind of the result a runner prints, in either of the two shapes", () => {
  const log = '{"role":"candidate","kind":"scratch-created"}\n';
  expect(
    stdoutKind(
      `${log}${JSON.stringify({ kind: "matched", x: [{ a: 1 }] }, null, 2)}\n`,
    ),
  ).toBe("matched");
  expect(
    stdoutKind(
      `${log}${JSON.stringify({ scenario: { id: "s", steps: [{ id: "a" }] }, result: { kind: "different" } }, null, 2)}\n`,
    ),
  ).toBe("different");
  expect(
    stdoutKind(`${JSON.stringify({ kind: "incomplete" }, null, 2)}\n`),
  ).toBe("incomplete");
  expect(stdoutKind(log)).toBeUndefined();
  expect(stdoutKind("")).toBeUndefined();
  expect(stdoutKind("not json\n{\nbroken")).toBeUndefined();
  expect(
    stdoutKind(`${JSON.stringify({ other: 1 }, null, 2)}\n`),
  ).toBeUndefined();
  expect(stdoutKind(`${log}[1, 2]\n`)).toBeUndefined();
});

type Script = {
  readonly exit?: number | null | undefined;
  readonly timedOut?: boolean | undefined;
  /** The kind each of the unit's result files says, or `skip` for no file. */
  readonly files?: readonly string[] | undefined;
  readonly stdout?: string | undefined;
  readonly leave?: string | undefined;
  /** The `methodCounts` the unit's result files carry (an Oracle result under `parity: "outcome"`). */
  readonly methodCounts?: { readonly [name: string]: number } | undefined;
  /** The refusals no audit read could judge on each build, as the unit's Oracle result carries them (one entry per refusal). */
  readonly unjudged?:
    | { readonly candidate: number; readonly rewrite: number }
    | undefined;
};
function fakeSpawner(
  script: (unit: string) => Script | undefined,
  calls: string[],
  seen: { cwd: string; timeoutMs: number }[] = [],
): Spawner {
  return async (argv, { cwd, timeoutMs, stdoutPath, stderrPath }) => {
    seen.push({ cwd, timeoutMs });
    const evidence = dirname(stdoutPath);
    const unit = basename(evidence);
    calls.push(unit);
    const plan = script(unit) ?? {};
    writeFileSync(stdoutPath, plan.stdout ?? '{"log":1}\n', { flag: "wx" });
    writeFileSync(stderrPath, "", { flag: "wx" });
    const command = [...argv];
    expect(command.length).toBeGreaterThan(1);
    const names =
      unit === "rewrite-oracle"
        ? ["m4-2-cli-task-versions.json", "m2-9-task-core.json"]
        : unit === "cli-m56-review-export-obsidian"
          ? ["oracle-result.json"]
          : [`${unit}.json`];
    (plan.files ?? names.map(() => "matched")).forEach((kind, at) => {
      const name = names[at];
      if (kind !== "skip" && name !== undefined)
        writeFileSync(
          join(evidence, name),
          `${JSON.stringify({
            kind,
            ...(plan.methodCounts && { methodCounts: plan.methodCounts }),
            ...(plan.unjudged && {
              candidate: {
                result: {
                  auditReads: [],
                  unjudgedRefusals: Array.from(
                    { length: plan.unjudged.candidate },
                    () => ({}),
                  ),
                },
              },
              rewrite: {
                result: {
                  auditReads: [],
                  unjudgedRefusals: Array.from(
                    { length: plan.unjudged.rewrite },
                    () => ({}),
                  ),
                },
              },
            }),
          })}\n`,
        );
    });
    if (plan.leave) writeFileSync(plan.leave, "x");
    const result: SpawnResult = {
      exitCode: plan.exit === undefined ? 0 : plan.exit,
      signal: null,
      timedOut: plan.timedOut === true,
    };
    return result;
  };
}

const clock = () => {
  let at = Date.parse("2026-11-22T14:00:00.000Z");
  return () => {
    at += 12_300;
    return new Date(at);
  };
};
const small: Map<string, Runner> = new Map([
  ["http-a", { kind: "m63-oracle" }],
  ["http-b", { kind: "m63-oracle" }],
  ["m2-9-task-core", { kind: "rewrite-oracle" }],
  ["m4-2-cli-task-versions", { kind: "rewrite-oracle" }],
  ["http-c", { kind: "m63-oracle" }],
  [
    "http-d",
    {
      kind: "none",
      reason:
        "No runner for the test, which is the reason a Scenario would be named here.",
    },
  ],
]);
const names = [...small.keys()].map((scenario) => ({ scenario }));
const forbidden = (root: string) => [join(root, "home", ".todo")];

it("runs one pair per Scenario in list order, writes its folder and records each result's sha256", () =>
  withScratch("position-batch", async (root) => {
    const calls: string[] = [];
    const seen: { cwd: string; timeoutMs: number }[] = [];
    const folder = join(root, "batch");
    const printed: string[] = [];
    const exit = await runBatch({
      scenarios: names,
      runners: small,
      context,
      exists: () => true,
      folder,
      allowMissing: true,
      spawn: fakeSpawner(() => undefined, calls, seen),
      now: clock(),
      print: (line) => printed.push(line),
    });
    expect(exit.code).toBe(0);
    // Each runner starts in the checkout it lives in, with the default five minutes.
    expect(seen).toHaveLength(4);
    for (const each of seen)
      expect(each).toEqual({ cwd: "/repo", timeoutMs: 300_000 });
    // The runner that takes two Scenarios runs once, where its first one is listed.
    expect(calls).toEqual(["http-a", "http-b", "rewrite-oracle", "http-c"]);
    expect(exit.records.map(({ unit, verdict }) => [unit, verdict])).toEqual([
      ["http-a", "matched"],
      ["http-b", "matched"],
      ["rewrite-oracle", "matched"],
      ["http-c", "matched"],
      ["http-d", "no-runner"],
    ]);
    const first = exit.records[0];
    expect(first?.seconds).toBe(12.3);
    expect(first?.results).toEqual([
      {
        path: "http-a/http-a.json",
        sha256: sha(`${JSON.stringify({ kind: "matched" })}\n`),
      },
    ]);
    expect(first?.stdoutSha256).toBe(sha('{"log":1}\n'));
    expect(first?.stderrSha256).toBe(sha(""));
    expect(exit.records[2]?.results?.map(({ path }) => path)).toEqual([
      "rewrite-oracle/m4-2-cli-task-versions.json",
      "rewrite-oracle/m2-9-task-core.json",
    ]);
    expect(printed.filter((line) => line.startsWith("matched")).length).toBe(4);
    const journal = readFileSync(join(folder, "position-batch.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { unit: string; verdict: string });
    expect(journal.map(({ unit }) => unit)).toEqual(
      exit.records.map(({ unit }) => unit),
    );
    const summary = JSON.parse(
      readFileSync(join(folder, "summary.json"), "utf8"),
    );
    expect(summary).toMatchObject({
      code: 0,
      matched: 4,
      noRunner: ["http-d"],
      notRun: [],
    });
    const mode = (path: string) => statSync(path).mode & 0o777;
    // Windows has no mode bits.
    if (hasPosixTools)
      expect([
        mode(folder),
        mode(join(folder, "http-a")),
        mode(join(folder, "position-batch.jsonl")),
        mode(join(folder, "summary.json")),
      ]).toEqual([0o700, 0o700, 0o600, 0o600]);
    // Only what it made: the journal, the summary and one folder with three files per runner.
    expect(readdirSync(folder).sort()).toEqual([
      "http-a",
      "http-b",
      "http-c",
      "position-batch.jsonl",
      "rewrite-oracle",
      "summary.json",
    ]);
    expect(readdirSync(join(folder, "http-a")).sort()).toEqual([
      "http-a.err",
      "http-a.json",
      "http-a.out",
    ]);
  }));

it("exits 4 for a Scenario with no runner, unless it is allowed", () =>
  withScratch("position-batch", async (root) => {
    const run = (name: string, allowMissing: boolean) =>
      runBatch({
        scenarios: names,
        runners: small,
        context,
        exists: () => true,
        folder: join(root, name),
        allowMissing,
        spawn: fakeSpawner(() => undefined, []),
        now: clock(),
      });
    expect((await run("strict", false)).code).toBe(4);
    expect((await run("allowed", true)).code).toBe(0);
    const summary = JSON.parse(
      readFileSync(join(root, "strict", "summary.json"), "utf8"),
    );
    expect(summary.code).toBe(4);
    expect(summary.noRunner).toEqual(["http-d"]);
  }));

it("stops at the first pair that is not matched, and says what it did not run", () =>
  withScratch("position-batch", async (root) => {
    for (const [name, script, verdict] of [
      ["failed", { exit: 1 }, "failed"],
      ["incomplete-result", { files: ["incomplete"] }, "inconsistent"],
      ["different-result", { files: ["different"] }, "inconsistent"],
      ["no-result-file", { files: ["skip"] }, "inconsistent"],
      ["timeout", { timedOut: true, exit: null }, "timeout"],
      ["signalled", { exit: null }, "failed"],
    ] as const) {
      const calls: string[] = [];
      const exit = await runBatch({
        scenarios: names,
        runners: small,
        context,
        exists: () => true,
        folder: join(root, name),
        allowMissing: true,
        spawn: fakeSpawner(
          (unit) => (unit === "http-b" ? script : undefined),
          calls,
        ),
        now: clock(),
      });
      expect([name, exit.code, calls, exit.stoppedAt]).toEqual([
        name,
        1,
        ["http-a", "http-b"],
        "http-b",
      ]);
      expect(exit.records.map((record) => record.verdict)).toEqual([
        "matched",
        verdict,
      ]);
      const summary = JSON.parse(
        readFileSync(join(root, name, "summary.json"), "utf8"),
      );
      expect(summary).toMatchObject({
        code: 1,
        stoppedAt: "http-b",
        matched: 1,
        notRun: ["rewrite-oracle", "http-c", "http-d"],
      });
    }
  }));

it("needs every result file of a runner that takes two Scenarios to say matched", () =>
  withScratch("position-batch", async (root) => {
    const exit = await runBatch({
      scenarios: names,
      runners: small,
      context,
      exists: () => true,
      folder: join(root, "b"),
      only: ["m2-9-task-core"],
      spawn: fakeSpawner(() => ({ files: ["matched", "different"] }), []),
      now: clock(),
    });
    expect(exit.code).toBe(1);
    expect(exit.records.map(({ unit, verdict }) => [unit, verdict])).toEqual([
      ["rewrite-oracle", "inconsistent"],
    ]);
    expect(exit.records[0]?.detail).toBe(
      "exit 0, but the result says matched, different",
    );
  }));

it("reads the verdict of a runner that prints its result from its stdout", () =>
  withScratch("position-batch", async (root) => {
    const table: Map<string, Runner> = new Map([
      ["cli-m53-quick-add", { kind: "m53-cli-activation" }],
      ["m52-cli-legacy-search", { kind: "search-oracle" }],
      ["cli-m54-set-recurrence", { kind: "m54-pair" }],
    ]);
    const list = [...table.keys()].map((scenario) => ({ scenario }));
    const printed = (kind: string) =>
      `{"log":1}\n${JSON.stringify({ scenario: { id: "s" }, result: { kind }, kind }, null, 2)}\n`;
    const ok = await runBatch({
      scenarios: list,
      runners: table,
      context,
      exists: () => true,
      folder: join(root, "ok"),
      spawn: fakeSpawner(() => ({ stdout: printed("matched"), files: [] }), []),
      now: clock(),
    });
    expect([ok.code, ok.records.map(({ verdict }) => verdict)]).toEqual([
      0,
      ["matched", "matched", "matched"],
    ]);
    const bad = await runBatch({
      scenarios: list,
      runners: table,
      context,
      exists: () => true,
      folder: join(root, "bad"),
      spawn: fakeSpawner(
        () => ({ stdout: printed("different"), files: [] }),
        [],
      ),
      now: clock(),
    });
    expect([bad.code, bad.records.map(({ verdict }) => verdict)]).toEqual([
      1,
      ["inconsistent"],
    ]);
    const mute = await runBatch({
      scenarios: list,
      runners: table,
      context,
      exists: () => true,
      folder: join(root, "mute"),
      spawn: fakeSpawner(() => ({ stdout: "{}\n", files: [] }), []),
      now: clock(),
    });
    expect(mute.records.map(({ verdict }) => verdict)).toEqual([
      "inconsistent",
    ]);
  }));

it("gives each runner the time it was given", () =>
  withScratch("position-batch", async (root) => {
    const seen: { cwd: string; timeoutMs: number }[] = [];
    await runBatch({
      scenarios: names,
      runners: small,
      context,
      exists: () => true,
      folder: join(root, "timed"),
      timeoutMs: 7_000,
      spawn: fakeSpawner(() => undefined, [], seen),
      now: clock(),
    });
    expect(seen.map(({ timeoutMs }) => timeoutMs)).toEqual([
      7_000, 7_000, 7_000, 7_000,
    ]);
  }));

it("runs only the Scenarios it is asked for and refuses one that is not on the list", () =>
  withScratch("position-batch", async (root) => {
    const calls: string[] = [];
    const exit = await runBatch({
      scenarios: names,
      runners: small,
      context,
      exists: () => true,
      folder: join(root, "only"),
      only: ["http-c", "http-a"],
      spawn: fakeSpawner(() => undefined, calls),
      now: clock(),
    });
    expect(calls).toEqual(["http-a", "http-c"]);
    expect(exit.code).toBe(0);
    await expect(
      runBatch({
        scenarios: names,
        runners: small,
        context,
        exists: () => true,
        folder: join(root, "unknown"),
        only: ["http-z"],
        spawn: fakeSpawner(() => undefined, calls),
      }),
    ).rejects.toThrow(
      "http-z is not a two-sided Scenario that compares a position",
    );
    expect(existsSync(join(root, "unknown"))).toBe(false);
    await expect(
      runBatch({
        scenarios: [{ scenario: "http-new" }],
        runners: small,
        context,
        exists: () => true,
        folder: join(root, "unmapped"),
        spawn: fakeSpawner(() => undefined, calls),
      }),
    ).rejects.toThrow(
      "http-new is on the position list and has no runner entry",
    );
    expect(existsSync(join(root, "unmapped"))).toBe(false);
  }));

it("prints the commands and runs nothing with --dry", () =>
  withScratch("position-batch", async (root) => {
    const calls: string[] = [];
    const printed: string[] = [];
    const exit = await runBatch({
      scenarios: names,
      runners: small,
      context,
      exists: () => true,
      folder: join(root, "dry"),
      dry: true,
      spawn: fakeSpawner(() => undefined, calls),
      print: (line) => printed.push(line),
    });
    expect([exit.code, calls, existsSync(join(root, "dry"))]).toEqual([
      0,
      [],
      false,
    ]);
    expect(printed).toEqual([
      `would run\thttp-a\tbun /repo/harness/scripts/m63-oracle.ts /builds/c15 /builds/rw /builds/rw/receipt.json /repo/harness/scenarios/http-a.json ${join(root, "dry", "http-a")}`,
      `would run\thttp-b\tbun /repo/harness/scripts/m63-oracle.ts /builds/c15 /builds/rw /builds/rw/receipt.json /repo/harness/scenarios/http-b.json ${join(root, "dry", "http-b")}`,
      `would run\trewrite-oracle\tpnpm --dir /repo exec bun harness/scripts/rewrite-oracle.ts /builds/c15 /builds/rw /builds/rw/receipt.json ${join(root, "dry", "rewrite-oracle")}`,
      `would run\thttp-c\tbun /repo/harness/scripts/m63-oracle.ts /builds/c15 /builds/rw /builds/rw/receipt.json /repo/harness/scenarios/http-c.json ${join(root, "dry", "http-c")}`,
      "no-runner\thttp-d\tNo runner for the test, which is the reason a Scenario would be named here.",
    ]);
  }));

it("refuses an existing batch folder and leaves everything in it alone", () =>
  withScratch("position-batch", async (root) => {
    const folder = join(root, "taken");
    mkdirSync(folder);
    writeFileSync(join(folder, "keep.txt"), "kept");
    await expect(
      runBatch({
        scenarios: names,
        runners: small,
        context,
        exists: () => true,
        folder,
        spawn: fakeSpawner(() => undefined, []),
      }),
    ).rejects.toThrow(`Refusing to reuse the batch folder ${folder}`);
    expect(readdirSync(folder)).toEqual(["keep.txt"]);
    expect(readFileSync(join(folder, "keep.txt"), "utf8")).toBe("kept");
  }));

it("fails a pair whose runner left something under the real HOME's .todo, and not one that was already there", () =>
  withScratch("position-batch", async (root) => {
    mkdirSync(join(root, "home"), { recursive: true });
    const leaked = forbidden(root);
    const bad = await runBatch({
      scenarios: names,
      runners: small,
      context,
      exists: () => true,
      folder: join(root, "bad"),
      forbidden: leaked,
      spawn: fakeSpawner(
        (unit) => (unit === "http-b" ? { leave: leaked[0] } : undefined),
        [],
      ),
      now: clock(),
    });
    expect(bad.records.map(({ unit, verdict }) => [unit, verdict])).toEqual([
      ["http-a", "matched"],
      ["http-b", "escaped-home"],
    ]);
    expect(bad.records[1]?.detail).toBe(`left ${leaked[0]}`);
    expect(bad.code).toBe(1);
    // It was there before this batch started: the batch does not blame a runner for it.
    const already = await runBatch({
      scenarios: names,
      runners: small,
      context,
      exists: () => true,
      folder: join(root, "already"),
      forbidden: leaked,
      allowMissing: true,
      spawn: fakeSpawner(() => undefined, []),
      now: clock(),
    });
    expect(already.code).toBe(0);
  }));

it.runIf(hasPosixTools)(
  "runs a real child to files, reports its exit, and stops a group that outlives its leader or its time",
  () =>
    withScratch("position-batch", async (root) => {
      const spawnReal = spawnToFiles();
      const one = async (name: string, script: string, timeoutMs: number) => {
        const stdoutPath = join(root, `${name}.out`);
        const stderrPath = join(root, `${name}.err`);
        const result = await spawnReal(["/bin/sh", "-c", script], {
          cwd: root,
          timeoutMs,
          stdoutPath,
          stderrPath,
        });
        return {
          result,
          out: readFileSync(stdoutPath, "utf8"),
          err: readFileSync(stderrPath, "utf8"),
        };
      };
      const ok = await one("ok", "echo said; echo oops >&2; exit 3", 20_000);
      expect(ok).toEqual({
        result: { exitCode: 3, signal: null, timedOut: false },
        out: "said\n",
        err: "oops\n",
      });
      const slow = await one("slow", "sleep 30", 300);
      expect(slow.result.timedOut).toBe(true);
      expect(slow.result.signal).toBe("SIGTERM");
      // The leader exits 0 and leaves a child in the group: the batch ends it and turns the exit into a failure.
      const pidFile = join(root, "left.pid");
      const left = await one(
        "left",
        `sleep 30 & echo $! > ${pidFile}; exit 0`,
        20_000,
      );
      expect(left.result).toEqual({
        exitCode: 70,
        signal: null,
        timedOut: false,
      });
      const straggler = Number(readFileSync(pidFile, "utf8"));
      expect(straggler).toBeGreaterThan(1);
      let gone = false;
      for (let tries = 0; tries < 100 && !gone; tries += 1) {
        try {
          process.kill(straggler, 0);
          await new Promise((resolve) => setTimeout(resolve, 20));
        } catch {
          gone = true;
        }
      }
      expect(gone).toBe(true);
      await expect(
        spawnReal(["/bin/sh", "-c", "true"], {
          cwd: root,
          timeoutMs: 1000,
          stdoutPath: join(root, "ok.out"),
          stderrPath: join(root, "again.err"),
        }),
      ).rejects.toThrow();
    }),
);

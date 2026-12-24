import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { withScratch } from "../../src/scratch.ts";
import { nearestRank } from "../electron/m5-9/summary.ts";
import { hostLoad, measurePhase, type PhaseUsage } from "./host.ts";
import {
  benchProfile,
  type ScratchServer,
  startScratchServer,
} from "./scratch-server.ts";
import { seedTasks } from "./seed.ts";

// Candidate 15 against the Rewrite on a machine in ordinary use (M9 3bca7668). Both servers run at once on scratch databases seeded
// alike, and each operation is timed on one and then at once on the other, the first of the two changing every time, so whatever else
// the machine does falls on both.
//
//   bun --no-install harness/scripts/normal-load/compare-c15.ts <report.json> <tasks> <CLI samples> <HTTP samples> <c15 bin> <rewrite bin>
//
// A CLI sample is a whole `todo` process, from its start to its exit: that is the cold read. An HTTP sample is one request to the
// running server: that is the warm one.

const [report, tasksArg, cliArg, httpArg, c15Bin, rewriteBin] =
  process.argv.slice(2);
const tasks = Number(tasksArg);
const cliSamples = Number(cliArg);
const httpSamples = Number(httpArg);
assert.ok(report && c15Bin && rewriteBin);
for (const path of [report, c15Bin, rewriteBin]) assert.ok(isAbsolute(path));
assert.ok(tasks >= 40 && cliSamples >= 3 && httpSamples >= 10);

type Side = {
  readonly name: "c15" | "rewrite";
  readonly server: ScratchServer;
  readonly rows: Awaited<ReturnType<typeof seedTasks>>;
};
type Operation = {
  readonly name: string;
  readonly run: (side: Side, turn: number) => Promise<unknown>;
  /** Work before a sample that is not part of it. */
  readonly prepare?: (side: Side, turn: number) => Promise<void> | void;
};

const importSize = 50;
const importItems = (turn: number) =>
  Array.from({ length: importSize }, (_, index) => ({
    external_id: `bench-import-${index}`,
    title: `Imported ${index} turn ${turn}`,
    project_name: `Project ${(index % 12) + 1}`,
  }));
const importFile = (side: Side) => join(side.server.home, "import.json");

async function cli(side: Side, args: readonly string[]) {
  const result = await side.server.cli([
    ...args,
    "--profile",
    benchProfile,
    "--format",
    "json",
  ]);
  assert.equal(
    result.exitCode,
    0,
    `${side.name} todo ${args.join(" ")}: ${result.stderr || result.stdout}`,
  );
  return result.stdout;
}

const http = async (
  side: Side,
  path: string,
  init?: Parameters<ScratchServer["request"]>[1],
) => (await side.server.request(path, init)).json();

/** An open Task without a due time or a Dependency; a different one each turn. */
const editable = (side: Side, turn: number) => {
  const row = side.rows[4 + (turn % 5) * 8];
  assert.ok(row);
  return row;
};
const version = async (side: Side, id: string): Promise<number> => {
  const task = await http(side, `${side.server.path}/tasks/${id}`);
  return task.version ?? task.row_version;
};
const versions = new Map<string, number>();
const readVersion = async (side: Side, turn: number) => {
  versions.set(side.name, await version(side, editable(side, turn).id));
};
const known = (side: Side) => versions.get(side.name) ?? 0;
/** The first Task of the seeded chain of Dependencies. */
const chained = (side: Side) => side.rows[11]?.id ?? "";

const cliOperations: readonly Operation[] = [
  { name: "--version", run: (side) => side.server.cli(["--version"]) },
  { name: "list", run: (side) => cli(side, ["list"]) },
  {
    name: "search (list --text)",
    run: (side) => cli(side, ["list", "--text", "wave 3"]),
  },
  {
    name: "add",
    run: (side, turn) => cli(side, ["add", `Added ${turn}`, "--priority=P2"]),
  },
  {
    name: "edit",
    prepare: readVersion,
    run: (side, turn) =>
      cli(side, [
        "edit",
        editable(side, turn).id,
        `--expected-version=${known(side)}`,
        `--desc=Edited ${turn}`,
      ]),
  },
  { name: "graph", run: (side) => cli(side, ["graph", chained(side)]) },
  {
    name: `import (${importSize} Tasks)`,
    prepare: (side, turn) =>
      writeFileSync(importFile(side), JSON.stringify(importItems(turn))),
    run: (side) => cli(side, ["import", importFile(side)]),
  },
  { name: "catalog", run: (side) => cli(side, ["catalog"]) },
  {
    name: "diagnostics",
    run: (side) =>
      cli(side, [
        "diagnostics",
        "--server",
        `http://127.0.0.1:${side.server.port}`,
      ]),
  },
];

const httpOperations: readonly Operation[] = [
  { name: "list", run: (side) => http(side, `${side.server.path}/tasks`) },
  {
    name: "search (?text=)",
    run: (side) => http(side, `${side.server.path}/tasks?text=wave%203`),
  },
  {
    name: "show",
    run: (side, turn) =>
      http(side, `${side.server.path}/tasks/${editable(side, turn).id}`),
  },
  {
    name: "add",
    run: (side, turn) =>
      http(side, `${side.server.path}/tasks`, {
        method: "POST",
        body: { title: `Added over HTTP ${turn}`, priority: "P2" },
      }),
  },
  {
    name: "edit",
    prepare: readVersion,
    run: (side, turn) =>
      http(side, `${side.server.path}/tasks/${editable(side, turn).id}`, {
        method: "PATCH",
        body: {
          from_version: known(side),
          changes: { description: `Edited over HTTP ${turn}` },
        },
      }),
  },
  {
    name: "graph",
    run: (side) =>
      http(side, `${side.server.path}/tasks/${chained(side)}/graph`),
  },
  {
    name: `import (${importSize} Tasks)`,
    run: (side, turn) =>
      http(side, `${side.server.path}/import`, {
        method: "POST",
        body: { items: importItems(100_000 + turn) },
      }),
  },
  { name: "catalog", run: (side) => http(side, `${side.server.path}/catalog`) },
  { name: "diagnostics", run: (side) => http(side, "/diagnostics") },
];

const rounded = (value: number | null) =>
  value === null ? null : Math.round(value * 100) / 100;

async function compare(
  kind: "CLI" | "HTTP",
  sides: readonly [Side, Side],
  { name, run, prepare }: Operation,
  samples: number,
) {
  const times: Record<string, number[]> = { c15: [], rewrite: [] };
  const warmups = 2;
  for (let turn = 0; turn < samples + warmups; turn++) {
    const [first, second] = sides;
    for (const side of turn % 2 ? [second, first] : [first, second]) {
      await prepare?.(side, turn);
      const started = performance.now();
      await run(side, turn);
      const ms = performance.now() - started;
      if (turn >= warmups) times[side.name]?.push(ms);
    }
  }
  const of = (side: string, quantile: number) =>
    rounded(
      nearestRank(
        [...(times[side] ?? [])].sort((a, b) => a - b),
        quantile,
      ),
    );
  const row = {
    kind,
    operation: name,
    samples,
    c15: { p50: of("c15", 0.5), p95: of("c15", 0.95) },
    rewrite: { p50: of("rewrite", 0.5), p95: of("rewrite", 0.95) },
  };
  const ratio = (row.rewrite.p50 ?? 0) / (row.c15.p50 ?? 1);
  console.log(
    `${kind}\t${name}\tc15 ${row.c15.p50}/${row.c15.p95}\trewrite ${row.rewrite.p50}/${row.rewrite.p95}\tx${ratio.toFixed(2)}`,
  );
  return { ...row, ratio: rounded(ratio) };
}

await withScratch("c15-compare", async (root, env) => {
  const servers: ScratchServer[] = [];
  try {
    const start = async (name: Side["name"], bin: string): Promise<Side> => {
      const server = await startScratchServer({ root, env, name, bin });
      servers.push(server);
      // Candidate 15's `init` leaves no Session for the CLI; the Rewrite's does.
      const login = await server.cli(
        ["login", "--profile", benchProfile, "--password-stdin"],
        `${server.passphrase}\n`,
      );
      assert.equal(login.exitCode, 0, login.stderr);
      return { name, server, rows: await seedTasks(server, tasks, 1) };
    };
    const c15 = await start("c15", c15Bin);
    const rewrite = await start("rewrite", rewriteBin);
    const sides = [c15, rewrite] as const;
    await delay(3000);
    const before = hostLoad();

    const usage: PhaseUsage[] = [];
    const measure = async (phase: string, work: () => Promise<unknown>) => {
      const result = await measurePhase(
        phase,
        {
          c15: () => [c15.server.pid],
          rewrite: () => [rewrite.server.pid],
        },
        work,
      );
      usage.push(result);
      console.log(JSON.stringify(result));
    };
    await measure("idle", () => delay(15_000));

    const rows = [];
    for (const operation of cliOperations)
      rows.push(await compare("CLI", sides, operation, cliSamples));
    for (const operation of httpOperations)
      rows.push(await compare("HTTP", sides, operation, httpSamples));

    // The same work at the same pace for both: a list, a search, a show and an edit with the read before it, five times a second.
    await measure("loaded: 25 requests a second", async () => {
      const mix = ["list", "search (?text=)", "show", "edit"].map((name) => {
        const operation = httpOperations.find((item) => item.name === name);
        assert.ok(operation);
        return operation;
      });
      const end = performance.now() + 15_000;
      await Promise.all(
        sides.map(async (side) => {
          for (let turn = 0; performance.now() < end; turn++) {
            const next = performance.now() + 200;
            for (const { run, prepare } of mix) {
              await prepare?.(side, turn);
              await run(side, turn);
            }
            await delay(Math.max(0, next - performance.now()));
          }
        }),
      );
    });
    await delay(3000);
    await measure("idle after", () => delay(10_000));
    writeFileSync(
      report,
      `${JSON.stringify({ tasks, before, after: hostLoad(), usage, rows }, null, 2)}\n`,
      { mode: 0o600 },
    );
  } finally {
    for (const server of servers) await server.stop();
  }
});

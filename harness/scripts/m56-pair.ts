// Ported into the harness for the position batch from W1's m56-pair.ts (P1 f9e70b82 window B, original sha256 046dd891ec2cedce6c7204da00ab72dd2ff4fcdf416af6c2f4589c50f88d7191):
// M5-6 opposed Oracle pair, CLI review/export/obsidian. Logic unchanged; only the imports, the Scenario path and the contract-id read now point inside this checkout.
// P1 f9e70b82 window B: the M5-6 opposed Oracle runner, ported from the retained harness-work/run-oracle.ts to import THIS head's harness (absolute paths), with a ranInPlanningDay assertion added.
// Runs the canonical M5-6 Scenario on compiled candidate 15 and a compiled rewrite, under §5.
// usage (repository root): bun run-oracle.ts <candidate bin dir> <rewrite bin dir> <out dir>
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { withCandidate15Runner } from "../src/candidate15.ts";
import type { CliSession } from "../src/cli/driver.ts";
import { withOnDemandCliRunner } from "../src/cli/on-demand.ts";
import { type M56Session, m56CliDriver } from "../src/m56-driver.ts";
import {
  derivePlanning,
  hostZone,
  ranInPlanningDay,
} from "../src/m56-planning.ts";
import { runOracle } from "../src/oracle.ts";
import { loadScenario } from "../src/scenario.ts";

const [candidateDir, rewriteDir, outDir] = process.argv.slice(2);
assert(candidateDir && rewriteDir && outDir);
const out = resolve(outDir);
mkdirSync(out, { recursive: true, mode: 0o700 });
const sha = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
const log = (row: object) => console.log(JSON.stringify(row));
const groups: object[] = [];
const ports: number[] = [];
const onGroupExit = (pgid: number, remaining: number, unreaped: number) => {
  groups.push({ pgid, remaining, unreaped });
  assert.equal(remaining + unreaped, 0);
};
const scenarioUrl = new URL(
  "../scenarios/cli-m56-review-export-obsidian.json",
  import.meta.url,
);
const scenario = await loadScenario(scenarioUrl);
const startedAt = new Date();
const zone = hostZone();
const planning = derivePlanning(startedAt, zone);
log({
  run: "m56-oracle",
  scenarioSha256: sha(scenarioUrl.pathname),
  zone,
  tz: process.env.TZ ?? null,
  offsetMinutes: startedAt.getTimezoneOffset(),
  startedAt: startedAt.toISOString(),
  planning,
});

const rewriteTodo = join(resolve(rewriteDir), "todo");
const identity = {
  candidate: {
    cli: sha(join(resolve(candidateDir), "todo")),
    server: sha(join(resolve(candidateDir), "todo-server")),
  },
  rewrite: {
    cli: sha(rewriteTodo),
    server: sha(join(resolve(rewriteDir), "todo-server")),
    engine: sha(join(resolve(rewriteDir), "libtodo-sqlite3.dylib")),
  },
};
log({ identity });
const passphrase = `Private fixture ${randomUUID()}`;
const setup = ["init", "login"].map((command) => [
  command,
  "--username",
  "owner",
  "--password-stdin",
  "--profile",
  "m56-cli",
  "--credential-profile",
  "m56-session",
  "--format",
  "json",
]);
async function prepare(
  session: CliSession & { database: string },
  signal: AbortSignal,
): Promise<M56Session> {
  for (const argv of setup) {
    const reply = await session.cliBytes(argv, {
      stdin: `${passphrase}\n`,
      signal,
    });
    assert.equal(
      reply.exitCode,
      0,
      reply.stdoutBytes.toString() + reply.stderrBytes.toString(),
    );
    assert(!reply.stdoutBytes.toString().includes(passphrase));
  }
  return {
    cliBytes: session.cliBytes,
    m56: { planning, root: dirname(session.database) },
  };
}

const result = await withCandidate15Runner(
  {
    binDirectory: resolve(candidateDir),
    onIsolation: (text) => log({ isolation: "candidate", text }),
    onGroupExit,
    onListen: (pgid, port) => {
      ports.push(port);
      log({ listening: { pgid, port } });
    },
  },
  (candidate) =>
    withOnDemandCliRunner(
      {
        command: [rewriteTodo],
        commandTimeoutMs: 20_000,
        onIsolation: (text) => log({ isolation: "rewrite", text }),
        onGroupExit,
      },
      (rewrite) =>
        runOracle(scenario, {
          signal: AbortSignal.timeout(300_000),
          candidate: {
            identity: { kind: "compiled", ...candidate.identity },
            drivers: { cli: m56CliDriver() },
            withSession: <A>(
              use: (session: M56Session) => Promise<A>,
              active: AbortSignal,
            ): Promise<A> =>
              candidate.withSession(async (session) =>
                use(await prepare(session, active)),
              ),
          },
          rewrite: {
            identity: {
              kind: "fixture",
              source: `compiled rewrite ${identity.rewrite.cli}`,
            },
            drivers: { cli: m56CliDriver() },
            withSession: <A>(
              use: (session: M56Session) => Promise<A>,
              active: AbortSignal,
            ): Promise<A> =>
              rewrite<A>(
                async (session) => use(await prepare(session, active)),
                active,
              ),
          },
        }),
    ),
);
const endedAt = new Date();
assert(
  ranInPlanningDay(planning, startedAt, endedAt),
  "the run crossed the end of the Planning day or the Honolulu due instant",
);
const counts: Record<string, number> = {};
for (const difference of result.differences)
  counts[difference.kind] = (counts[difference.kind] ?? 0) + 1;
const unexpected = result.differences
  .filter(({ kind }) => kind === "unexpected")
  .map(({ step, path, candidate, rewrite }) => ({
    step,
    path,
    candidate,
    rewrite,
  }));
const failures = (["candidate", "rewrite"] as const).map((side) => {
  const run = result[side].result;
  return {
    side,
    kind: run.kind,
    steps: run.steps.length,
    failure: run.kind === "failed" ? run.failure : undefined,
  };
});
const summary = {
  verdict: result.kind,
  startedAt: startedAt.toISOString(),
  endedAt: endedAt.toISOString(),
  zone,
  planning,
  identity,
  differencesByKind: counts,
  unexpected,
  unwitnessed: result.unwitnessed.length,
  runs: failures,
  groups: groups.length,
  ports,
};
const full = JSON.stringify(result);
writeFileSync(join(out, "oracle-result.json"), `${full}\n`, { mode: 0o600 });
writeFileSync(
  join(out, "summary.json"),
  `${JSON.stringify(summary, null, 2)}\n`,
  { mode: 0o600 },
);
log({
  ...summary,
  resultSha256: createHash("sha256").update(`${full}\n`).digest("hex"),
  unexpected: unexpected.length,
});
for (const row of unexpected.slice(0, 40)) log({ unexpected: row });
process.exit(result.kind === "matched" ? 0 : 1);

// Runs one HTTP Scenario that has a provisioning recipe (src/position-recipes.ts) on compiled candidate 15 and a compiled rewrite,
// under the section 5 profile, through the same Oracle as every other runner.
// usage: bun harness/scripts/recipe-oracle.ts <candidate bin> <rewrite bin> <build receipt> <scenario json> <evidence dir>
// Each build gets its own scratch HOME, Store and server. Hold the 14310 lease before running it. P1 21b3086e.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import {
  type Candidate15Session,
  loadScenario,
  runOracle,
  withCandidate15Runner,
} from "../src/index.ts";
import { recipes } from "../src/position-recipes.ts";
import {
  provisionRecipe,
  type RecipeSession,
  recipeDriver,
} from "../src/recipe-setup.ts";
import { readRewriteBuild } from "../src/rewrite/build.ts";
import { requireReleasedListener } from "../src/rewrite/process-evidence.ts";
import { withRewriteSession } from "../src/rewrite/session.ts";

const [candidateBin, bin, receiptPath, scenarioPath, evidence] =
  process.argv.slice(2);
assert.ok(
  candidateBin && bin && receiptPath && scenarioPath && evidence,
  "usage: recipe-oracle.ts <candidate bin> <rewrite bin> <build receipt> <scenario json> <evidence dir>",
);
for (const path of [candidateBin, bin, receiptPath, scenarioPath, evidence])
  assert.ok(isAbsolute(path), `Supply absolute paths, not ${path}`);
const build = readRewriteBuild(bin, receiptPath);
const scenarioBytes = readFileSync(scenarioPath);
const scenario = await loadScenario(scenarioPath);
assert.equal(
  basename(scenarioPath, ".json"),
  scenario.id,
  "The file name is the Scenario's id",
);
const found = recipes.get(scenario.id);
if (found === undefined)
  throw new Error(`${scenario.id} has no provisioning recipe`);
const recipe = found;
const controller = new AbortController();
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.once(name, () => controller.abort(new Error(name)));
const signal = AbortSignal.any([
  controller.signal,
  AbortSignal.timeout(280_000),
]);
const report = (event: object) => console.log(JSON.stringify(event));
const passphrase = `Private fixture ${randomUUID()}`;
const version = `todo 0.1.0 build=${build.source} contract=${build.contract}`;
const candidateRoots = new Set<string>();
const candidatePorts = new Set<number>();

async function prepareCandidate(
  session: Candidate15Session,
): Promise<RecipeSession> {
  const root = dirname(session.home);
  assert.equal(candidateRoots.has(root), false, "Reused a scratch root");
  candidateRoots.add(root);
  candidatePorts.add(session.port);
  report({
    role: "candidate",
    kind: "scratch-created",
    root,
    port: session.port,
  });
  const init = await session.cliBytes(
    [
      "init",
      "--profile",
      recipe.profile,
      "--password-stdin",
      "--format",
      "json",
    ],
    { stdin: `${passphrase}\n`, signal },
  );
  assert.equal(init.exitCode, 0, init.stderrBytes.toString());
  return provisionRecipe(
    session as never,
    { role: "candidate", recipe, passphrase, signal },
    { home: session.home, database: session.database },
  );
}

report({
  run: "recipe-oracle",
  scenario: scenario.id,
  scenarioSha256: createHash("sha256").update(scenarioBytes).digest("hex"),
  steps: scenario.steps.length,
  startedAt: new Date().toISOString(),
});
const result = await withCandidate15Runner(
  {
    binDirectory: candidateBin,
    signal,
    onIsolation: (controls) => report({ role: "candidate", controls }),
    onGroupExit(pgid, remaining, unreaped) {
      report({ role: "candidate", pgid, remaining, unreaped });
      assert.equal(remaining + unreaped, 0);
    },
    onListen: (pgid, port) => report({ role: "candidate", pgid, port }),
  },
  async (candidate) => {
    assert.equal(
      candidate.identity.source,
      "d9a9ef9a8f7f1c49ba309025d33016471389669f",
    );
    return runOracle<RecipeSession, RecipeSession>(scenario, {
      signal,
      candidate: {
        identity: { kind: "compiled", ...candidate.identity },
        drivers: { http: recipeDriver() },
        withSession: (use) =>
          candidate.withSession(async (session) =>
            use(await prepareCandidate(session)),
          ),
      },
      rewrite: {
        identity: {
          kind: "compiled",
          source: build.source,
          sha256: { cli: build.sha256.cli, server: build.sha256.server },
          version,
        },
        drivers: { http: recipeDriver() },
        withSession: (use, active) =>
          withRewriteSession(
            {
              build,
              profileName: recipe.profile,
              passphrase,
              signal: active,
              report,
            },
            async (session) => {
              assert.equal(session.version, version);
              return use(
                await provisionRecipe(
                  session,
                  { role: "rewrite", recipe, passphrase, signal: active },
                  { database: session.database },
                ),
              );
            },
          ),
      },
    });
  },
);
const out = join(evidence, `${scenario.id}.json`);
assert.equal(existsSync(out), false, "Refusing to overwrite a result");
const text = `${JSON.stringify(result)}\n`;
writeFileSync(out, text, { flag: "wx", mode: 0o600 });
for (const root of candidateRoots) assert.equal(existsSync(root), false);
for (const port of candidatePorts) requireReleasedListener(port);
const counts: Record<string, number> = {};
for (const difference of result.differences)
  counts[difference.kind] = (counts[difference.kind] ?? 0) + 1;
report({
  verdict: result.kind,
  resultSha256: createHash("sha256").update(text).digest("hex"),
  differencesByKind: counts,
  unwitnessed: result.unwitnessed.length,
  runs: [result.candidate.result, result.rewrite.result].map((run) => ({
    kind: run.kind,
    steps: run.steps.length,
    ...(run.kind === "failed" && { failure: run.failure }),
  })),
  endedAt: new Date().toISOString(),
});
process.exit(result.kind === "matched" ? 0 : 1);

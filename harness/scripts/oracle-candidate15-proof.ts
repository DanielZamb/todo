import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { withCleanup } from "../src/cleanup-error.mjs";
import {
  type Candidate15Session,
  cliDriver,
  httpDriver,
  loadScenario,
  type OracleBuild,
  runOracle,
  sseDriver,
  withCandidate15Runner,
} from "../src/index.ts";

const [binDirectory, evidenceDirectory] = process.argv.slice(2);
assert.ok(binDirectory && isAbsolute(binDirectory));
assert.ok(evidenceDirectory && isAbsolute(evidenceDirectory));
assert.equal(statSync(evidenceDirectory).mode & 0o077, 0);

const document = await loadScenario(
  new URL("../fixtures/m1-8/protected-sessions.json", import.meta.url),
);
const receipt = JSON.parse(
  readFileSync(join(binDirectory, "receipt.json"), "utf8"),
);
const interrupted = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => interrupted.abort(new Error(signal)));
const signal = AbortSignal.any([
  interrupted.signal,
  AbortSignal.timeout(60_000),
]);
const roots = new Set<string>();
const ports: number[] = [];
const groups = new Map<number, { remaining: number; unreaped: number }>();
const report = (entry: unknown) => console.log(JSON.stringify(entry));

const run = async () => {
  await withCandidate15Runner(
    {
      binDirectory,
      signal,
      onIsolation: console.log,
      onListen(pgid, port) {
        ports.push(port);
        report({ pgid, port });
      },
      onGroupExit(pgid, remaining, unreaped) {
        groups.set(pgid, { remaining, unreaped });
        report({ pgid, remaining, unreaped });
      },
    },
    async (runner) => {
      assert.deepEqual(runner.identity, receipt.identity);
      const build: OracleBuild<Candidate15Session> = {
        identity: { kind: "compiled", ...runner.identity },
        drivers: { cli: cliDriver(), http: httpDriver, sse: sseDriver() },
        withSession: (use) =>
          runner.withSession(async (session) => {
            const root = dirname(session.home);
            assert.ok(!roots.has(root));
            assert.ok(existsSync(session.database));
            roots.add(root);
            return use(session);
          }),
      };
      const result = await runOracle(document, {
        candidate: build,
        rewrite: build,
        signal,
      });
      writeFileSync(
        join(evidenceDirectory, "protected-sessions.json"),
        JSON.stringify(result),
        { mode: 0o600, flag: "wx" },
      );
      report({
        proof: "same pinned candidate build on independent sessions",
        comparison: result.kind,
        candidate: result.candidate.result.kind,
        rewrite: result.rewrite.result.kind,
        differences: result.differences.map(({ step, path, kind }) => ({
          step,
          path,
          kind,
        })),
      });
      assert.equal(result.kind, "matched");
      for (const run of [result.candidate.result, result.rewrite.result]) {
        assert.deepEqual(
          run.steps.map(({ id }) => id),
          ["health", "version", "initialize", "stream-refusal"],
        );
        assert.deepEqual(
          run.evidence?.map(({ step }) => step),
          ["version", "initialize"],
        );
      }
      assert.deepEqual(
        result.differences.map(({ step, path, kind }) => ({
          step,
          path,
          kind,
        })),
        [
          {
            step: "initialize",
            path: "/output/value/generated_at",
            kind: "normalization",
          },
        ],
      );
    },
  );
  assert.equal(new Set(ports).size, 2);
  assert.equal(roots.size, 2);
};

await withCleanup(run, () => {
  for (const root of roots) assert.equal(existsSync(root), false);
  for (const members of groups.values())
    assert.deepEqual(members, { remaining: 0, unreaped: 0 });
  report({ releasedSessions: roots.size, endedGroups: groups.size });
});

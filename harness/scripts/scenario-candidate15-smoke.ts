import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import {
  type Candidate15Session,
  cliDriver,
  httpDriver,
  loadScenario,
  runScenario,
  withCandidate15Build,
  withCandidate15Runner,
} from "../src/index.ts";

const interrupted = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => interrupted.abort(new Error(signal)));

const directory = new URL("../fixtures/m1-3/", import.meta.url);
const [passing, failing] = await Promise.all([
  loadScenario(new URL("compiled-health.json", directory)),
  loadScenario(new URL("compiled-health-mismatch.json", directory)),
]);

const [source, path, ...extra] = process.argv.slice(2);
if (!source || !path || extra.length)
  throw new Error(
    "Usage: scenario-candidate15-smoke.ts --built <retained pair directory> | <source repo> <pnpm store>",
  );

async function prove(binDirectory: string) {
  const signal = AbortSignal.any([
    interrupted.signal,
    AbortSignal.timeout(45_000),
  ]);
  const roots = new Set<string>();
  const onGroupExit = (pgid: number, remaining: number, unreaped: number) => {
    console.log(JSON.stringify({ pgid, remaining, unreaped }));
    assert.equal(remaining + unreaped, 0);
  };
  await withCandidate15Runner(
    {
      binDirectory,
      signal,
      onIsolation: console.log,
      onGroupExit,
      onListen: (pgid, port) => console.log(JSON.stringify({ pgid, port })),
    },
    async (runner) => {
      console.log(JSON.stringify(runner.identity));
      const withSession = <A>(
        use: (session: Candidate15Session) => Promise<A>,
      ) =>
        runner.withSession(async (session) => {
          const root = dirname(session.home);
          assert.ok(!roots.has(root));
          assert.ok(existsSync(session.database));
          roots.add(root);
          return use(session);
        });
      const drivers = { cli: cliDriver(), http: httpDriver };
      const success = await runScenario(passing, {
        withSession,
        drivers,
        signal,
      });
      assert.equal(success.kind, "passed");
      assert.deepEqual(
        success.steps.map(({ id }) => id),
        ["http-health", "cli-version"],
      );

      const mismatch = await runScenario(failing, {
        withSession,
        drivers,
        signal,
      });
      assert.deepEqual(mismatch.kind === "failed" && mismatch.failure, {
        kind: "assertion",
        step: "http-health",
        differences: [
          {
            path: "/body/service",
            expected: "wrong-service",
            actual: { kind: "value", value: "todo-server" },
          },
        ],
      });
      assert.deepEqual(
        mismatch.steps.map(({ id }) => id),
        ["http-health"],
      );

      const refusal = await runScenario(passing, {
        withSession,
        signal,
        drivers: {
          ...drivers,
          cli: async () => {
            throw new Error("intentional Driver refusal");
          },
        },
      });
      assert.deepEqual(refusal.kind === "failed" && refusal.failure, {
        kind: "driver",
        step: "cli-version",
        surface: "cli",
        message: "intentional Driver refusal",
      });

      const cancellation = new AbortController();
      const aborted = await runScenario(passing, {
        withSession,
        signal: AbortSignal.any([signal, cancellation.signal]),
        drivers: {
          ...drivers,
          http: async (context) => {
            const request = httpDriver(context);
            cancellation.abort(new Error("intentional Scenario abort"));
            return request;
          },
        },
      });
      assert.deepEqual(aborted.kind === "failed" && aborted.failure, {
        kind: "aborted",
        step: "http-health",
        message: "intentional Scenario abort",
      });
      assert.deepEqual(aborted.steps, []);
      assert.equal(roots.size, 4);
    },
  );
  for (const root of roots) assert.equal(existsSync(root), false);
  console.log("Four distinct scratch sessions removed");
}

if (source === "--built") await prove(path);
else
  await withCandidate15Build(
    {
      sourceRepo: source,
      pnpmStore: path,
      signal: interrupted.signal,
      onLog: console.log,
    },
    prove,
  );

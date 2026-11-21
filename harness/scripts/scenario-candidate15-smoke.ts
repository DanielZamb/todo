import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Schema } from "effect";
import {
  type Candidate15Session,
  loadScenario,
  runScenario,
  type ScenarioDriver,
  withCandidate15Build,
  withCandidate15Runner,
} from "../src/index.ts";

const interrupted = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => interrupted.abort(new Error(signal)));

const decodeJson = Schema.decodeUnknownSync(Schema.Json);
const proofCli: ScenarioDriver<Candidate15Session> = async ({
  session,
  input,
}) => {
  if (!isDeepStrictEqual(input, ["--version"]))
    throw new Error('Proof caller accepts only ["--version"]');
  const argv = ["--version"];
  return { argv, ...(await session.cli(argv)) };
};
const proofHttp: ScenarioDriver<Candidate15Session> = async ({
  session,
  input,
  signal,
}) => {
  if (input !== "/health") throw new Error("Proof caller accepts only /health");
  const response = await session.request(input, { signal });
  return { status: response.status, body: decodeJson(await response.json()) };
};
const onGroupExit = (pgid: number, remaining: number) =>
  console.log(JSON.stringify({ pgid, remaining }));

const [sourceRepo, pnpmStore, ...extra] = process.argv.slice(2);
if (!sourceRepo || !pnpmStore || extra.length)
  throw new Error(
    "Usage: scenario-candidate15-smoke.ts <source repo> <pnpm store>",
  );

const directory = new URL("../fixtures/m1-3/", import.meta.url);
const [passing, failing] = await Promise.all([
  loadScenario(new URL("compiled-health.json", directory)),
  loadScenario(new URL("compiled-health-mismatch.json", directory)),
]);

const buildDirectory = await withCandidate15Build(
  {
    sourceRepo,
    pnpmStore,
    signal: interrupted.signal,
    onLog: console.log,
    onGroupExit,
  },
  async (binDirectory) => {
    console.log(JSON.stringify({ binDirectory }));
    await withCandidate15Runner(
      {
        binDirectory,
        signal: AbortSignal.any([
          interrupted.signal,
          AbortSignal.timeout(45_000),
        ]),
        onIsolation: console.log,
        onGroupExit,
        onListen: (pgid, port) => console.log(JSON.stringify({ pgid, port })),
      },
      async (runner) => {
        console.log(JSON.stringify(runner.identity));
        const roots: string[] = [];
        async function withSession<A>(
          use: (session: Candidate15Session) => Promise<A>,
        ) {
          return runner.withSession(async (session) => {
            const root = dirname(session.home);
            const marker = join(session.home, "scenario-sentinel");
            assert.equal(roots.includes(root), false);
            assert.equal(existsSync(session.database), true);
            assert.equal(existsSync(marker), false);
            writeFileSync(marker, "scenario state");
            roots.push(root);
            console.log(
              JSON.stringify({
                home: session.home,
                database: session.database,
                port: session.port,
              }),
            );
            return use(session);
          });
        }

        const drivers = { cli: proofCli, http: proofHttp };
        const success = await runScenario(passing, { withSession, drivers });
        console.log(JSON.stringify(success));
        assert.equal(success.kind, "passed");
        assert.deepEqual(
          success.steps.map(({ id }) => id),
          ["cli-version", "http-health"],
        );
        assert.equal(roots.length, 1);
        assert.equal(existsSync(roots[0] ?? ""), false);

        const mismatch = await runScenario(failing, { withSession, drivers });
        console.log(JSON.stringify(mismatch));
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
        assert.equal(roots.length, 2);
        assert.equal(existsSync(roots[1] ?? ""), false);

        const refusal = await runScenario(passing, {
          withSession,
          drivers: {
            ...drivers,
            cli: async () => {
              throw new Error("intentional Driver refusal");
            },
          },
        });
        console.log(JSON.stringify(refusal));
        assert.deepEqual(refusal.kind === "failed" && refusal.failure, {
          kind: "driver",
          step: "cli-version",
          surface: "cli",
          message: "intentional Driver refusal",
        });
        assert.equal(roots.length, 3);
        assert.equal(existsSync(roots[2] ?? ""), false);

        const cancellation = new AbortController();
        const aborted = await runScenario(passing, {
          withSession,
          signal: cancellation.signal,
          drivers: {
            ...drivers,
            http: async (context) => {
              const request = proofHttp(context);
              cancellation.abort(new Error("intentional Scenario abort"));
              return request;
            },
          },
        });
        console.log(JSON.stringify(aborted));
        assert.deepEqual(aborted.kind === "failed" && aborted.failure, {
          kind: "aborted",
          step: "http-health",
          message: "intentional Scenario abort",
        });
        assert.deepEqual(
          aborted.steps.map(({ id }) => id),
          ["cli-version"],
        );
        assert.equal(roots.length, 4);
        assert.equal(existsSync(roots[3] ?? ""), false);
        console.log("Four distinct scratch sessions removed");
      },
    );
    const opened = spawnSync("/usr/sbin/lsof", ["+D", binDirectory], {
      encoding: "utf8",
      timeout: 3000,
    });
    console.log(
      JSON.stringify({
        binDirectory,
        lsofExit: opened.status,
        openFiles: opened.stdout,
      }),
    );
    assert.equal(opened.status, 1);
    assert.equal(opened.stderr, "");
    assert.equal(opened.stdout, "");
    return binDirectory;
  },
);
assert.equal(existsSync(dirname(buildDirectory)), false);
console.log("Candidate 15 build root removed");

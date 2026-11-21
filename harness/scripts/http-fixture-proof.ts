import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { requestCandidate15 } from "../src/candidate15-request.ts";
import { withCleanup } from "../src/cleanup-error.mjs";
import {
  httpDriver,
  loadScenario,
  runScenario,
  type Scenario,
} from "../src/index.ts";
import { proveIsolation, sandboxExec } from "../src/isolation.ts";
import { loopbackPort } from "../src/listener.ts";
import { startGroup, stopGroup } from "../src/process-group.ts";
import {
  isCleanupFailure,
  protectScratch,
  withScratch,
} from "../src/scratch.ts";

const [c15Document, rewriteDocument, mutant, ...extra] = process.argv.slice(2);
if (
  !c15Document ||
  !rewriteDocument ||
  (mutant && mutant !== "--bytes-mutant") ||
  extra.length
)
  throw new Error(
    "Usage: http-fixture-proof.ts <pinned candidate 15 JSON> <committed rewrite JSON> [--bytes-mutant]",
  );
const candidate = resolve(c15Document);
const rewrite = resolve(rewriteDocument);
const serverScript = fileURLToPath(
  new URL("./http-fixture-server.ts", import.meta.url),
);
const [rewriteScenario, candidateScenario] = await Promise.all([
  loadScenario(
    new URL("../fixtures/m1-4/rewrite-http-fixture.json", import.meta.url),
  ),
  loadScenario(
    new URL("../fixtures/m1-4/candidate15-http.json", import.meta.url),
  ),
]);

const interrupted = new AbortController();
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.once(name, () => interrupted.abort(new Error(name)));
const signal = AbortSignal.any([
  interrupted.signal,
  AbortSignal.timeout(60_000),
]);
const evidence = (pgid: number, remaining: number) =>
  console.log(JSON.stringify({ pgid, remaining }));

await withScratch("http-proof", async (root, env) => {
  const profile = await proveIsolation(root, env, console.log, evidence);
  const roots = new Set<string>();

  async function run(scenario: Scenario, file: string, mode: string) {
    const result = await runScenario(scenario, {
      drivers: { http: httpDriver },
      signal,
      withSession: (use) =>
        withScratch("http-fixture", async (sessionRoot, sessionEnv) => {
          assert.equal(roots.has(sessionRoot), false);
          roots.add(sessionRoot);
          const server = startGroup(
            [
              sandboxExec,
              "-f",
              profile,
              process.execPath,
              serverScript,
              file,
              mode,
            ],
            {
              cwd: sessionRoot,
              env: sessionEnv,
            },
          );
          let pending: Promise<Response> | undefined;
          const run = async () => {
            const pgid = server.pgid;
            assert.ok(pgid);
            const startup = AbortSignal.any([
              signal,
              AbortSignal.timeout(5_000),
            ]);
            let port: number | undefined;
            while (server.running && port === undefined) {
              startup.throwIfAborted();
              port = loopbackPort(pgid);
              if (port === undefined)
                await delay(30, undefined, { signal: startup });
            }
            assert.ok(port, server.stderr);
            const ownedPort = port;
            console.log(JSON.stringify({ sessionRoot, mode, pgid, port }));
            return await use({
              request(path, options) {
                if (!server.running || loopbackPort(pgid) !== ownedPort)
                  throw new Error("Fixture server lost its owned listener");
                pending = requestCandidate15({
                  root: sessionRoot,
                  env: sessionEnv,
                  profile,
                  port: ownedPort,
                  path,
                  options,
                  signal,
                  evidence,
                });
                return pending;
              },
            });
          };
          return withCleanup(
            run,
            async () => {
              try {
                await pending;
              } catch (error) {
                if (isCleanupFailure(error)) throw error;
              }
            },
            () =>
              protectScratch(sessionRoot, () =>
                stopGroup(server.pgid, evidence),
              ),
          );
        }),
    });
    for (const path of roots) assert.equal(existsSync(path), false);
    console.log(
      JSON.stringify({
        mode,
        result: result.kind,
        steps: result.steps.map(({ id }) => id),
        ...(result.kind === "failed" && { failure: result.failure }),
        released: roots.size,
      }),
    );
    return result.kind === "failed" ? result.failure : null;
  }

  const normal = await run(
    rewriteScenario,
    rewrite,
    mutant ? "rewrite-bytes-mutant" : "rewrite",
  );
  if (normal)
    throw new Error(
      normal.kind === "driver" ? normal.message : JSON.stringify(normal),
    );

  assert.deepEqual(await run(rewriteScenario, rewrite, "rewrite-old-health"), {
    kind: "driver",
    step: "health",
    surface: "http",
    message:
      "GET /health HTTP 200 /body/contract_major does not satisfy served schema",
  });
  const health = candidateScenario.steps.find(({ id }) => id === "health");
  const denied = candidateScenario.steps.find(
    ({ id }) => id === "task-unauthorized",
  );
  assert.ok(health && denied);
  assert.deepEqual(
    await run(
      { ...candidateScenario, steps: [health] },
      candidate,
      "c15-new-health",
    ),
    {
      kind: "driver",
      step: "health",
      surface: "http",
      message:
        "GET /health HTTP 200 /body/contract_major does not satisfy served schema",
    },
  );
  assert.deepEqual(
    await run(
      { ...candidateScenario, steps: [denied] },
      candidate,
      "c15-reference-error",
    ),
    {
      kind: "driver",
      step: "task-unauthorized",
      surface: "http",
      message:
        "GET /profiles/fixture/tasks/example (/profiles/{profile}/tasks/{task}) HTTP 401 /body/exit_code does not satisfy served schema",
    },
  );
  const streamed = await run(
    {
      id: "stream-refusal",
      normalize: [],
      steps: [
        {
          ...health,
          id: "stream",
          input: {
            kind: "request",
            method: "GET",
            path: "/profiles/fixture/events",
          },
        },
      ],
    },
    candidate,
    "c15-stream",
  );
  assert.equal(streamed?.kind, "driver");
  if (streamed?.kind === "driver")
    assert.match(
      streamed.message,
      /GET \/profiles\/fixture\/events HTTP 200 \/contentType: use the SSE Driver/u,
    );
  const oversized = await run(
    { ...candidateScenario, steps: [health] },
    candidate,
    "c15-oversize",
  );
  assert.equal(oversized?.kind, "driver");
  if (oversized?.kind === "driver")
    assert.match(
      oversized.message,
      /GET \/health HTTP 200 \/body: exceeds 16 MiB/u,
    );
});

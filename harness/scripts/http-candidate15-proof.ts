import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { withCleanup } from "../src/cleanup-error.mjs";
import {
  type Candidate15Session,
  httpDriver,
  loadScenario,
  runScenario,
  withCandidate15Runner,
} from "../src/index.ts";

const [binDirectory, committedDocument, ...extra] = process.argv.slice(2);
if (!binDirectory || !committedDocument || extra.length)
  throw new Error(
    "Usage: http-candidate15-proof.ts <retained bin directory> <pinned candidate 15 OpenAPI JSON>",
  );

const expected: unknown = JSON.parse(readFileSync(committedDocument, "utf8"));
const [passing, mismatch, authenticated] = await Promise.all([
  loadScenario(
    new URL("../fixtures/m1-4/candidate15-http.json", import.meta.url),
  ),
  loadScenario(
    new URL("../fixtures/m1-4/candidate15-http-mismatch.json", import.meta.url),
  ),
  loadScenario(
    new URL(
      "../fixtures/m1-4/candidate15-authenticated-task.json",
      import.meta.url,
    ),
  ),
]);
const interrupted = new AbortController();
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.once(name, () => interrupted.abort(new Error(name)));
const signal = AbortSignal.any([
  interrupted.signal,
  AbortSignal.timeout(60_000),
]);

await withCandidate15Runner(
  {
    binDirectory,
    signal,
    onIsolation: console.log,
    onListen: (pgid, port) => console.log(JSON.stringify({ pgid, port })),
    onGroupExit: (pgid, remaining) =>
      console.log(JSON.stringify({ pgid, remaining })),
  },
  async (runner) => {
    console.log(JSON.stringify(runner.identity));
    assert.deepEqual(runner.identity, {
      source: "d9a9ef9a8f7f1c49ba309025d33016471389669f",
      sha256: {
        cli: "fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3",
        server:
          "e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1",
      },
      version:
        "todo 0.1.0 build=d9a9ef9a8f7f1c49ba309025d33016471389669f contract=4c932cfc8b3dea7c53565e421b9f0c583c3b43e064d69b6034b76cfdde5cc0bc",
    });
    const roots = new Set<string>();
    async function withSession<A>(
      use: (session: Candidate15Session) => Promise<A>,
      passphrase?: string,
    ) {
      const before = roots.size;
      const run = async () => {
        return await runner.withSession(async (session) => {
          const root = dirname(session.home);
          assert.equal(roots.has(root), false);
          assert.equal(existsSync(session.database), true);
          roots.add(root);
          console.log(
            JSON.stringify({
              root,
              database: session.database,
              port: session.port,
            }),
          );
          if (passphrase) {
            const init = await session.cli(
              ["--profile", "m1-4-fixture", "init", "--password-stdin"],
              { stdin: `${passphrase}\n` },
            );
            assert.equal(init.exitCode, 0, "Scratch candidate 15 init failed");
            console.log("Scratch candidate 15 init exit=0");
          }
          return use(session);
        });
      };
      return withCleanup(run, () => {
        assert.equal(roots.size, before + 1);
        for (const root of roots) assert.equal(existsSync(root), false);
      });
    }

    const drivers = { http: httpDriver };
    const runOptions = {
      withSession: <A>(use: (session: Candidate15Session) => Promise<A>) =>
        withSession(use),
      drivers,
      signal,
    };
    const result = await runScenario(passing, runOptions);
    if (result.kind === "failed")
      throw new Error(JSON.stringify(result.failure));
    for (const { id, observed } of result.steps) {
      assert.ok(observed && typeof observed === "object" && "body" in observed);
      if (id === "openapi") {
        assert.ok(
          isDeepStrictEqual(observed.body, expected),
          "Served candidate 15 OpenAPI differs from the pinned generated document",
        );
        console.log(
          JSON.stringify({
            id,
            status: 200,
            sha256: "sha256" in observed ? observed.sha256 : null,
            documentContent: "matches pin",
          }),
        );
      } else {
        console.log(JSON.stringify({ id, observed }));
      }
    }

    const failed = await runScenario(mismatch, runOptions);
    assert.deepEqual(failed.kind === "failed" && failed.failure, {
      kind: "assertion",
      step: "health",
      differences: [
        {
          path: "/body/service",
          expected: "intentional mismatch",
          actual: { kind: "value", value: "todo-server" },
        },
      ],
    });
    console.log(JSON.stringify(failed));

    const passphrase = randomUUID();
    const signedIn = await runScenario(
      {
        ...authenticated,
        steps: authenticated.steps.map((step) =>
          step.id === "sign-in"
            ? {
                ...step,
                input: {
                  kind: "request",
                  method: "POST",
                  path: "/auth/sessions",
                  json: { passphrase },
                },
              }
            : step,
        ),
      },
      {
        ...runOptions,
        withSession: (use) => withSession(use, passphrase),
      },
    );
    if (signedIn.kind === "failed") {
      const failure = signedIn.failure;
      const step = "step" in failure ? failure.step : "session";
      throw new Error(
        `Authenticated candidate 15 Scenario failed at ${step} (${failure.kind})`,
      );
    }
    console.log(
      JSON.stringify({
        scenario: signedIn.scenarioId,
        steps: signedIn.steps.map(({ id }) => id),
        result: signedIn.kind,
        released: roots.size,
      }),
    );
  },
);

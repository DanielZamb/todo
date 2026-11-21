import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  type CliEvidence,
  cliDriver,
  loadScenario,
  runScenario,
  withCandidate15Runner,
  withOnDemandCliRunner,
} from "../src/index.ts";

const [mode, candidate, rewrite, build, ...extra] = process.argv.slice(2);
if (
  mode !== "--built" ||
  !candidate ||
  Boolean(rewrite) !== Boolean(build) ||
  extra.length
)
  throw new Error(
    "Usage: cli-compiled-proof.ts --built <pinned bin directory> [<compiled rewrite CLI> <rewrite build SHA>]",
  );
const interrupted = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => interrupted.abort(new Error(signal)));
const signal = AbortSignal.any([
  interrupted.signal,
  AbortSignal.timeout(60_000),
]);
const roots = new Set<string>();
const stopped = new Map<number, number>();
const receipts: CliEvidence[] = [];
const observe = cliDriver((entry) => {
  receipts.push(entry);
  console.log(JSON.stringify({ cli: entry }));
});
const onGroupExit = (pgid: number, remaining: number) => {
  stopped.set(pgid, remaining);
  console.log(JSON.stringify({ pgid, remaining }));
};
const scenario = await loadScenario(
  new URL("../fixtures/m1-5/candidate15-cli.json", import.meta.url),
);
await withCandidate15Runner(
  {
    binDirectory: resolve(candidate),
    signal,
    onIsolation: console.log,
    onGroupExit,
    onListen: (pgid, port) => console.log(JSON.stringify({ pgid, port })),
  },
  async (runner) => {
    console.log(JSON.stringify(runner.identity));
    assert.equal(
      runner.identity.source,
      "d9a9ef9a8f7f1c49ba309025d33016471389669f",
    );
    assert.deepEqual(runner.identity.sha256, {
      cli: "fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3",
      server:
        "e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1",
    });
    const result = await runScenario(scenario, {
      withSession: (use) =>
        runner.withSession(async (session) => {
          roots.add(dirname(session.home));
          return use(session);
        }),
      drivers: { cli: observe },
      signal,
    });
    if (result.kind === "failed")
      throw new Error(JSON.stringify(result.failure));
    assert.deepEqual(
      receipts.map(({ exitCode }) => exitCode),
      [0, 0, 2, 0],
    );
    assert.deepEqual(
      receipts.map(({ stderr }) => stderr),
      [
        {
          encoding: "utf8",
          data: "Notice: This CLI is optimized for agents and strict consistency. Human? run `todo --help-human-flag` for guided onboarding.\n",
        },
        { encoding: "utf8", data: "" },
        { encoding: "utf8", data: "" },
        { encoding: "utf8", data: "" },
      ],
    );
  },
);

if (rewrite && build) await proveRewrite(resolve(rewrite), build);
assert.equal(roots.size, rewrite ? 2 : 1);
for (const root of roots) assert.equal(existsSync(root), false);
assert.ok(stopped.size >= (rewrite ? 10 : 8));
assert.ok([...stopped.values()].every((count) => count === 0));
console.log(
  JSON.stringify({ sessionsRemoved: roots.size, groupsEnded: stopped.size }),
);

async function proveRewrite(cli: string, build: string) {
  const hash = createHash("sha256");
  for await (const bytes of Bun.file(cli).stream()) hash.update(bytes);
  console.log(
    JSON.stringify({ rewriteBuild: build, sha256: hash.digest("hex") }),
  );
  await withOnDemandCliRunner(
    { command: [cli], onIsolation: console.log, onGroupExit },
    async (withSession) => {
      const result = await runScenario(
        {
          id: "rewrite-skeleton-cli",
          normalize: [],
          steps: [
            {
              id: "skeleton",
              surface: "cli",
              input: { argv: [], output: "json" },
              expect: [
                {
                  path: "",
                  value: {
                    exitCode: 0,
                    signal: null,
                    output: {
                      kind: "json",
                      value: { name: "todo", build, state: "skeleton" },
                      stderr: { encoding: "utf8", data: "" },
                    },
                  },
                },
              ],
            },
          ],
        },
        {
          withSession: (use, active) =>
            withSession((session) => {
              roots.add(dirname(session.home));
              return use(session);
            }, active),
          drivers: { cli: observe },
          signal,
        },
      );
      if (result.kind === "failed")
        throw new Error(JSON.stringify(result.failure));
      assert.deepEqual(receipts.at(-1)?.stderr, { encoding: "utf8", data: "" });
    },
  );
}

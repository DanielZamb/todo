import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { CONTRACT_ID } from "@todo/contract";
import {
  type CliSession,
  cliDriver,
  type OracleBuild,
  runOracle,
  withCandidate15Runner,
} from "../../../../harness/src/index.ts";
import {
  proveIsolation,
  sandboxExec,
} from "../../../../harness/src/isolation.ts";
import { loopbackPort } from "../../../../harness/src/listener.ts";
import {
  runGroupBytes,
  startGroup,
  stopGroup,
} from "../../../../harness/src/process-group.ts";
import { withScratch } from "../../../../harness/src/scratch.ts";

const [candidateDir, rewriteDir, source, scenarioPath, cliName = "todo"] =
  process.argv.slice(2);
assert.ok(candidateDir && rewriteDir && source && scenarioPath);
const cli = resolve(rewriteDir, cliName);
const server = resolve(rewriteDir, "todo-server");
const sha256 = (file: string) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const engine = resolve(rewriteDir, "libtodo-sqlite3.dylib");
const initialEngine = sha256(engine);
const version = `todo v0.1.0 build=${source} contract=${CONTRACT_ID}`;
const identity = { cli: sha256(cli), server: sha256(server) };
const signal = AbortSignal.timeout(60_000);
const secret = crypto.randomUUID();
const profile = "search-fixture";
const report = (fields: object) =>
  process.stderr.write(`${JSON.stringify(fields)}\n`);
const group = (pgid: number, remaining: number, unreaped: number) => {
  report({ pgid, remaining, unreaped });
  assert.equal(remaining + unreaped, 0);
};

async function ready(session: CliSession) {
  for (const cmd of ["init", "login"]) {
    const { exitCode, stderrBytes } = await session.cliBytes(
      [
        cmd,
        "--username",
        "owner",
        "--password-stdin",
        "--profile",
        profile,
        "--format",
        "json",
      ],
      { stdin: `${secret}\n`, signal },
    );
    assert.equal(exitCode, 0, stderrBytes.toString());
  }
}
const rewrite: OracleBuild<CliSession> = {
  identity: { kind: "compiled", source, sha256: identity, version },
  drivers: { cli: cliDriver() },
  withSession: (use) =>
    withScratch("m52-oracle", async (root, env) => {
      const sandbox = await proveIsolation(
        root,
        env,
        (controls) => report({ controls }),
        group,
      );
      const database = join(root, "todo.db");
      const bound = startGroup([sandboxExec, "-f", sandbox, server], {
        cwd: root,
        env: { ...env, TODO_PORT: "0", TODO_DB: database },
      });
      try {
        assert.ok(bound.pgid);
        const timeout = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
        let port: number | undefined;
        while (
          port === undefined ||
          !bound.stdout.includes('"state":"ready"')
        ) {
          timeout.throwIfAborted();
          assert(bound.running, bound.stderr);
          port = loopbackPort(bound.pgid);
          if (port === undefined || !bound.stdout.includes('"state":"ready"'))
            await delay(40, undefined, { signal: timeout });
        }
        assert.equal(
          JSON.parse(bound.stdout.trim().split("\n")[0] ?? "{}").build,
          source,
        );
        report({
          rewritePort: port,
          pgid: bound.pgid,
          version,
          engine: initialEngine,
        });
        const session: CliSession = {
          cliBytes: (argv, { stdin, signal }) =>
            runGroupBytes(
              [sandboxExec, "-f", sandbox, cli, ...argv, "--db", database],
              {
                cwd: root,
                env,
                signal,
                timeoutMs: 10_000,
                evidence: group,
                ...(stdin && { stdin }),
              },
            ),
        };
        const receipt = await session.cliBytes(["--version"], { signal });
        assert.equal(receipt.exitCode, 0);
        assert.equal(receipt.stdoutBytes.toString().trimEnd(), version);
        await ready(session);
        return await use(session);
      } finally {
        await stopGroup(bound.pgid, group);
      }
    }),
};

const scenarioBytes = readFileSync(scenarioPath);
assert.equal(
  createHash("sha256").update(scenarioBytes).digest("hex"),
  "bb7342382e2f791c53b0e9ced5d26c7ba5523005101cb29d7f2dac4564bf49c2",
);
const scenario = JSON.parse(scenarioBytes.toString("utf8"));
const result = await withCandidate15Runner(
  {
    binDirectory: resolve(candidateDir),
    signal,
    onIsolation: (controls) => report({ controls }),
    onGroupExit: group,
    onListen: (pgid, port) => report({ candidatePort: port, pgid }),
  },
  async (candidate) => {
    assert.deepEqual(candidate.identity.sha256, {
      cli: "fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3",
      server:
        "e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1",
    });
    return runOracle(scenario, {
      signal,
      candidate: {
        identity: { kind: "compiled", ...candidate.identity },
        drivers: { cli: cliDriver() },
        withSession: (use) =>
          candidate.withSession(async (session) => {
            await ready(session);
            return use(session);
          }),
      },
      rewrite,
    });
  },
);
assert.deepEqual({ cli: sha256(cli), server: sha256(server) }, identity);
process.stdout.write(`${JSON.stringify({ scenario, result }, null, 2)}\n`);
assert.equal(sha256(engine), initialEngine);
assert.equal(result.kind, "matched");

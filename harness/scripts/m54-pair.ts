// Ported into the harness for the position batch from W1's m54-pair.ts (P1 f9e70b82 window B, original sha256 94b87d5e30c77d796fdc8dcde81bcd4e9a244dd09cc5cc0ec45020fa5301ecf3):
// M5-4 opposed Oracle pair, CLI set-recurrence. Logic unchanged; only the imports, the Scenario path and the contract-id read now point inside this checkout.
// P1 f9e70b82 window B: the M5-4 opposed pair runner, ported from the retained shipping-stock.ts (pair mode only) to import THIS head's harness.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  candidate15Source,
  readCandidate15Version,
} from "../src/candidate15-identity.ts";
import { requestCandidate15 } from "../src/candidate15-request.ts";
import { withCandidate15Session } from "../src/candidate15-session.ts";
import {
  type CliSession,
  cliDriver,
  loadScenario,
  runOracle,
} from "../src/index.ts";
import { proveIsolation, sandboxExec } from "../src/isolation.ts";
import { loopbackPort } from "../src/listener.ts";
import {
  countGroupMembers,
  runGroupBytes,
  startGroup,
  stopGroup,
} from "../src/process-group.ts";
import { readRewriteBuild, verifyDigest } from "../src/rewrite/build.ts";
import { protectScratch, withScratch } from "../src/scratch.ts";

const CONTRACT_ID = /CONTRACT_ID =\s*"([0-9a-f]+)"/u.exec(
  readFileSync(
    new URL("../../packages/contract/src/contract-id.ts", import.meta.url),
    "utf8",
  ),
)?.[1];

const [mode, bin, receipt, ...rest] = process.argv.slice(2);
assert(mode === "pair" && bin && receipt);
const build = readRewriteBuild(resolve(bin), resolve(receipt));
assert.equal(build.contract, CONTRACT_ID);
const trace = (value: object) =>
  process.stderr.write(`${JSON.stringify(value)}\n`);
const groups = new Set<number>();
const roots = new Set<string>();
const ports = new Set<number>();
function group(pgid: number, remaining: number, unreaped: number) {
  groups.add(pgid);
  trace({ pgid, remaining, unreaped });
  assert.equal(remaining + unreaped, 0);
}
function listener(pgid: number, port: number) {
  assert(
    Number.isSafeInteger(port) && port > 0 && port !== 4310 && port !== 14310,
  );
  ports.add(port);
  trace({ pgid, port });
}
function root(path: string) {
  roots.add(path);
  trace({ root: path });
}
const signal = AbortSignal.timeout(45_000);
const profile = "m54-cli";
const flags = ["--profile", profile, "--format", "json"];
const version = `todo 0.1.0 build=${build.source} contract=${build.contract}`;
function logged(session: CliSession, role: string): CliSession {
  return {
    async cliBytes(argv, options) {
      const result = await session.cliBytes(argv, options);
      const stdout = result.stdoutBytes.toString("utf8");
      const stderr = result.stderrBytes.toString("utf8");
      assert(
        options.stdin === undefined ||
          ![stdout, stderr].some((s) =>
            s.includes(options.stdin?.trim() ?? ""),
          ),
      );
      trace({
        role,
        argv,
        exitCode: result.exitCode,
        signal: result.signal,
        stdout,
        stderr,
      });
      return result;
    },
  };
}
async function setup(session: CliSession) {
  const stdin = `Inert M5-4 fixture ${randomUUID()}\n`;
  for (const command of ["init", "login"]) {
    const result = await session.cliBytes(
      [command, "--username", "owner", "--password-stdin", ...flags],
      { stdin, signal },
    );
    assert.equal(result.exitCode, 0);
    assert.equal(result.signal, null);
  }
}
async function rewrite<A>(
  use: (
    session: CliSession,
    info: { port: number; database: string; exec: typeof runGroupBytes },
  ) => Promise<A>,
  active = signal,
) {
  return withScratch("m54", async (path, env) => {
    root(path);
    trace({
      role: "rewrite",
      cwd: path,
      home: env.HOME,
      tmpdir: env.TMPDIR,
      database: join(path, "db"),
      portRequest: 0,
    });
    const sandbox = await proveIsolation(
      path,
      env,
      (controls) => trace({ controls }),
      group,
    );
    assert.equal(
      spawnSync("/usr/bin/shasum", ["-a", "256", sandbox], {
        encoding: "utf8",
      }).stdout?.split(" ")[0],
      "7f34755b080e2be71cfbb2bdbff45f4dedc7ff5790ff22c1bebbdd83a9044ac7",
    );
    const database = join(path, "db");
    const scoped = { ...env, TODO_DB: database, TODO_PORT: "0" };
    const product = startGroup([sandboxExec, "-f", sandbox, build.server], {
      cwd: path,
      env: scoped,
    });
    try {
      const pgid = product.pgid;
      assert(pgid);
      const ready = AbortSignal.any([active, AbortSignal.timeout(7500)]);
      let port: number | undefined;
      while (!port || !product.stdout.includes('"state":"ready"')) {
        ready.throwIfAborted();
        assert(product.running, product.stderr);
        port = loopbackPort(pgid);
        if (!port || !product.stdout.includes('"state":"ready"'))
          await delay(40, undefined, { signal: ready });
      }
      listener(pgid, port);
      const boot = JSON.parse(product.stdout.trim().split("\n")[0] ?? "{}");
      assert.equal(boot.port, port);
      assert.equal(boot.build, build.source);
      assert.equal(boot.engine.version, "3.54.1");
      const served = await requestCandidate15({
        root: path,
        env,
        profile: sandbox,
        port,
        path: "/openapi.json",
        options: undefined,
        signal: active,
        evidence: group,
      });
      assert.equal(served.status, 200);
      const document = Buffer.from(await served.arrayBuffer());
      assert.deepEqual(
        document,
        readFileSync(
          new URL("../../packages/contract/openapi.json", import.meta.url),
        ),
      );
      trace({
        boot,
        identity: build.sha256,
        version,
        openapiHeaders: [...served.headers],
        openapiSha256: createHash("sha256").update(document).digest("hex"),
      });
      const exec: typeof runGroupBytes = (argv, options) =>
        runGroupBytes([sandboxExec, "-f", sandbox, ...argv], {
          ...options,
          cwd: path,
          env: scoped,
          evidence: group,
        });
      const session = logged(
        {
          cliBytes: (argv, options) =>
            exec([build.cli, ...argv], {
              ...options,
              cwd: path,
              env: scoped,
              timeoutMs: 9000,
            }),
        },
        "rewrite",
      );
      const shown = await session.cliBytes(["--version"], { signal: active });
      assert.equal(shown.exitCode, 0);
      assert.equal(shown.stdoutBytes.toString("utf8").trimEnd(), version);
      await setup(session);
      return await use(session, { port, database, exec });
    } finally {
      await protectScratch(path, () => stopGroup(product.pgid, group));
      trace({ serverExit: await product.exited });
    }
  });
}

try {
  {
    const [candidate, scenarioFile] = rest;
    assert(candidate && scenarioFile);
    verifyDigest(
      resolve(scenarioFile),
      "e19bc9c83350ab3f30ce6aa13c191498681213dbf7b3fe307d9fd237be129711",
    );
    const scenario = await loadScenario(resolve(scenarioFile));
    const candidates = {
      cli: "fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3",
      server:
        "e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1",
    };
    const verifyCandidate = () => {
      verifyDigest(join(candidate, "todo"), candidates.cli);
      verifyDigest(join(candidate, "todo-server"), candidates.server);
    };
    verifyCandidate();
    const result = await withScratch("m54-c15", async (path, env) => {
      root(path);
      const profile = await proveIsolation(
        path,
        env,
        (controls) => trace({ controls }),
        group,
      );
      verifyDigest(
        profile,
        "7f34755b080e2be71cfbb2bdbff45f4dedc7ff5790ff22c1bebbdd83a9044ac7",
      );
      const binaries = {
        cli: join(candidate, "todo"),
        server: join(candidate, "todo-server"),
      };
      const candidateProduct = await runGroupBytes(
        [sandboxExec, "-f", profile, binaries.cli, "--version"],
        {
          cwd: path,
          env,
          timeoutMs: 5000,
          signal,
          evidence: group,
        },
      );
      const candidateVersion = candidateProduct.stdoutBytes.toString("utf8");
      const { build: candidateBuild } = readCandidate15Version({
        exitCode: candidateProduct.exitCode,
        stdout: candidateVersion,
      });
      assert.equal(candidateProduct.signal, null);
      assert.equal(candidateBuild, candidate15Source);
      const identity = {
        kind: "compiled",
        source: candidate15Source,
        sha256: candidates,
        version: candidateVersion.trimEnd(),
      } as const;
      return runOracle(scenario, {
        signal,
        candidate: {
          identity,
          drivers: { cli: cliDriver() },
          withSession: (use, active) =>
            withCandidate15Session(
              {
                binaries,
                profile,
                build: candidateBuild,
                signal: active,
                evidence: group,
                listening: listener,
              },
              async (session) => {
                root(dirname(session.home));
                const served = await session.request("/openapi.json");
                assert.equal(served.status, 200);
                const document = Buffer.from(await served.arrayBuffer());
                assert(JSON.parse(document.toString("utf8")).paths);
                trace({
                  health: session.health,
                  identity,
                  cwd: dirname(session.home),
                  home: session.home,
                  tmpdir: join(dirname(session.home), "tmp"),
                  database: session.database,
                  profile: "m54-cli",
                  openapiHeaders: [...served.headers],
                  openapiSha256: createHash("sha256")
                    .update(document)
                    .digest("hex"),
                });
                const instrumented = logged(session, "candidate");
                await setup(instrumented);
                return use(instrumented);
              },
            ),
        },
        rewrite: {
          identity: {
            kind: "compiled",
            source: build.source,
            version,
            sha256: { cli: build.sha256.cli, server: build.sha256.server },
          },
          drivers: { cli: cliDriver() },
          withSession: (use, active) => rewrite(use, active),
        },
      });
    });
    verifyCandidate();
    console.log(JSON.stringify(result, null, 2));
    assert.equal(mode, "pair");
    assert.equal(result.kind, "matched");
    assert.equal(result.candidate.result.steps.length, 7);
    assert.equal(result.rewrite.result.steps.length, 7);
    for (const { result: side } of [result.candidate, result.rewrite]) {
      assert.equal(side.evidence?.length, 7);
      assert.equal(side.steps.at(-1)?.id, "history");
    }
  }
} finally {
  build.verify();
  const ps = spawnSync("/bin/ps", ["-ax", "-o", "pgid=,state="], {
    encoding: "utf8",
    timeout: 3000,
  });
  assert.equal(ps.status, 0);
  const processCensus = Array.from(groups, (pgid) => ({
    pgid,
    ...countGroupMembers(ps.stdout, pgid),
  }));
  const listenerCensus = Array.from(ports, (port) => {
    const state = spawnSync(
      "/usr/sbin/lsof",
      ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"],
      { encoding: "utf8", timeout: 3000 },
    );
    return {
      port,
      status: state.status,
      stdout: state.stdout,
      stderr: state.stderr,
    };
  });
  const rootCensus = Array.from(roots, (path) => ({
    path,
    exists: existsSync(path),
  }));
  trace({ processCensus, listenerCensus, rootCensus });
  assert(
    processCensus.every(
      ({ remaining, unreaped }) => remaining + unreaped === 0,
    ),
  );
  assert(
    listenerCensus.every(
      ({ status, stdout, stderr }) => status === 1 && !stdout && !stderr,
    ),
  );
  assert(rootCensus.every(({ exists }) => !exists));
}

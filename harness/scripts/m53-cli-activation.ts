import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { requestCandidate15 } from "../src/candidate15-request.ts";
import {
  type CliSession,
  cliDriver,
  loadScenario,
  type OracleBuild,
  runOracle,
  withCandidate15Runner,
} from "../src/index.ts";
import { proveIsolation, sandboxExec } from "../src/isolation.ts";
import { loopbackPort } from "../src/listener.ts";
import { runGroupBytes, startGroup, stopGroup } from "../src/process-group.ts";
import { protectScratch, withScratch } from "../src/scratch.ts";

const [
  candidateDir,
  rewriteDir,
  cliBuild,
  serverBuild,
  contract,
  cliName = "todo",
] = process.argv.slice(2);
assert(candidateDir && rewriteDir && cliBuild && serverBuild && contract);
const scenario = await loadScenario(
  new URL("../scenarios/cli-m53-quick-add.json", import.meta.url),
);
const cli = resolve(rewriteDir, cliName);
const server = resolve(rewriteDir, "todo-server");
const engine = resolve(rewriteDir, "libtodo-sqlite3.dylib");
const sha256 = (file: string) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const digest = () => ({
  cli: sha256(cli),
  server: sha256(server),
  engine: sha256(engine),
});
const identity = digest();
const signal = AbortSignal.timeout(60_000);
const report = (value: object) =>
  process.stderr.write(`${JSON.stringify(value)}\n`);
function group(pgid: number, remaining: number, unreaped: number) {
  report({ pgid, remaining, unreaped });
  assert.equal(remaining + unreaped, 0);
}

async function setup(session: CliSession, build: string) {
  const stdin = `Inert Quick add fixture ${randomUUID()}\n`;
  for (const command of ["init", "login"]) {
    const argv = [
      command,
      "--username",
      "owner",
      "--password-stdin",
      "--profile",
      "quick-fixture",
      "--credential-profile",
      "m53-session",
      "--format",
      "json",
    ];
    const reply = await session.cliBytes(argv, { stdin, signal });
    const stdout = reply.stdoutBytes.toString("utf8");
    const stderr = reply.stderrBytes.toString("utf8");
    assert(!stdout.includes(stdin.trim()) && !stderr.includes(stdin.trim()));
    report({
      build,
      argv,
      exitCode: reply.exitCode,
      signal: reply.signal,
      stdout,
      stderr,
    });
    assert.equal(reply.exitCode, 0);
    assert.equal(reply.signal, null);
  }
}

async function terminal(session: CliSession, build: string) {
  const call = async (argv: readonly string[], format: string) => {
    const result = await session.cliBytes(
      [
        ...argv,
        "--profile",
        "quick-fixture",
        "--credential-profile",
        "m53-session",
        "--format",
        format,
      ],
      { signal },
    );
    const text = {
      stdout: result.stdoutBytes.toString("utf8"),
      stderr: result.stderrBytes.toString("utf8"),
    };
    report({
      terminal: true,
      build,
      argv,
      format,
      exitCode: result.exitCode,
      signal: result.signal,
      ...text,
    });
    assert.equal(result.signal, null);
    return { ...text, exitCode: result.exitCode };
  };
  const added = await call(
    [
      "add",
      "--parse",
      "Post",
      "release",
      "notes",
      "due:2031-02-11",
      "p2",
      "@Launch",
      "#ops",
    ],
    "md",
  );
  assert.equal(added.exitCode, 0);
  assert.equal(added.stderr, "");
  const id = /\(id: ([0-9a-f-]{36}), v:1\)/u.exec(added.stdout)?.[1];
  assert(id);
  const shown = await call(["show", id], "json");
  assert.equal(shown.exitCode, 0);
  const { task } = JSON.parse(shown.stdout);
  assert.equal(task.id, id);
  assert.equal(task.updated_at, task.created_at);
  assert(Number.isFinite(Date.parse(task.created_at)));
  assert.equal(
    added.stdout,
    `# Task\n\n- [ ] [P2] Post release notes (id: ${id}, v:1) #ops @Launch due:2031-02-11\n\n- status: open\n- entity_version: 1\n- created_at: ${task.created_at}\n- updated_at: ${task.updated_at}\n`,
  );
  const history = await call(["history", id], "json");
  assert.equal(history.exitCode, 0);
  const { entries } = JSON.parse(history.stdout);
  assert.deepEqual(
    entries.map(
      ({
        seq,
        event,
        outcome,
      }: {
        seq: number;
        event: { kind: string };
        outcome: string;
      }) => [seq, event.kind, outcome],
    ),
    [[7, "TaskCreated", "committed"]],
  );
  const refused = await call(
    ["add", "--parse", "Send", "notes", "p1", "p2"],
    "md",
  );
  assert.deepEqual(refused, {
    exitCode: 2,
    stdout: "",
    stderr:
      "# Error\n\nerror 2 - validation or usage\n\n- code: invalid_args\n- message: Use one priority\n",
  });
}

let rewriteRoot = "";
const version = `todo 0.1.0 build=${cliBuild} contract=${contract}`;
const rewrite: OracleBuild<CliSession> = {
  identity: {
    kind: "compiled",
    source: cliBuild,
    sha256: { cli: identity.cli, server: identity.server },
    version,
  },
  drivers: { cli: cliDriver() },
  withSession: (use) =>
    withScratch("m53-oracle", async (root, env) => {
      rewriteRoot = root;
      const sandbox = await proveIsolation(
        root,
        env,
        (controls) => report({ controls }),
        group,
      );
      const database = join(root, "todo.db");
      const envForProduct = { ...env, TODO_DB: database, TODO_PORT: "0" };
      const bound = startGroup([sandboxExec, "-f", sandbox, server], {
        cwd: root,
        env: envForProduct,
      });
      try {
        const pgid = bound.pgid;
        assert(pgid);
        const ready = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
        let port: number | undefined;
        while (!port || !bound.stdout.includes('"state":"ready"')) {
          ready.throwIfAborted();
          assert(bound.running, bound.stderr);
          port = loopbackPort(pgid);
          if (!port || !bound.stdout.includes('"state":"ready"'))
            await delay(40, undefined, { signal: ready });
        }
        const boot = JSON.parse(bound.stdout.trim().split("\n")[0] ?? "{}");
        assert.equal(boot.build, serverBuild);
        assert.equal(boot.port, port);
        report({ root, pgid, port, boot, engine: identity.engine });
        const openapi = await requestCandidate15({
          root,
          env,
          profile: sandbox,
          port,
          path: "/openapi.json",
          options: undefined,
          signal,
          evidence: group,
        });
        assert.equal(openapi.status, 200);
        const document = await openapi.text();
        assert.equal(
          document,
          readFileSync(
            new URL("../../packages/contract/openapi.json", import.meta.url),
            "utf8",
          ),
        );
        report({
          openapiSha256: createHash("sha256").update(document).digest("hex"),
        });
        const session: CliSession = {
          cliBytes: (argv, { stdin, signal }) => {
            assert(bound.running);
            return runGroupBytes([sandboxExec, "-f", sandbox, cli, ...argv], {
              cwd: root,
              env: envForProduct,
              timeoutMs: 10_000,
              signal,
              evidence: group,
              ...(stdin !== undefined && { stdin }),
            });
          },
        };
        const receipt = await session.cliBytes(["--version"], { signal });
        assert.equal(receipt.exitCode, 0);
        const actual = receipt.stdoutBytes.toString("utf8").trimEnd();
        assert.equal(actual, version);
        report({ version: actual, identity });
        await setup(session, cliBuild);
        const result = await use(session);
        if (cliName === "todo") await terminal(session, cliBuild);
        return result;
      } finally {
        await protectScratch(root, () => stopGroup(bound.pgid, group));
        assert.equal(loopbackPort(bound.pgid ?? 0), undefined);
      }
    }),
};

const candidateBin = resolve(candidateDir);
const candidateDigest = () => ({
  cli: sha256(join(candidateBin, "todo")),
  server: sha256(join(candidateBin, "todo-server")),
});
const candidateIdentity = candidateDigest();
let candidateHome = "";
const result = await withCandidate15Runner(
  {
    binDirectory: candidateBin,
    signal,
    onIsolation: (controls) => report({ controls }),
    onGroupExit: group,
    onListen: (pgid, port) => report({ pgid, port }),
  },
  (candidate) => {
    assert.deepEqual(candidate.identity.sha256, candidateIdentity);
    return runOracle(scenario, {
      signal,
      candidate: {
        identity: { kind: "compiled", ...candidate.identity },
        drivers: { cli: cliDriver() },
        withSession: (use) =>
          candidate.withSession(async (session) => {
            candidateHome = session.home;
            report({ home: candidateHome, health: session.health });
            await setup(session, candidate.identity.source);
            const result = await use(session);
            if (cliName === "todo")
              await terminal(session, candidate.identity.source);
            return result;
          }),
      },
      rewrite,
    });
  },
);
assert.deepEqual(digest(), identity);
assert.deepEqual(candidateDigest(), candidateIdentity);
assert(candidateHome && !existsSync(candidateHome));
assert(rewriteRoot && !existsSync(rewriteRoot));
report({ candidateHome, rewriteRoot, released: true });
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
assert.equal(result.kind, "matched");

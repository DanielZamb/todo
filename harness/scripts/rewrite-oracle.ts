import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { Schema } from "effect";
import type { CliSession } from "../src/cli/driver.ts";
import type { HttpSession } from "../src/http/driver.ts";
import {
  type Candidate15Session,
  cliDriver,
  httpDriver,
  loadScenario,
  runOracle,
  withCandidate15Runner,
} from "../src/index.ts";
import { readRewriteBuild, verifyDigest } from "../src/rewrite/build.ts";
import { requireReleasedListener } from "../src/rewrite/process-evidence.ts";
import { withRewriteSession } from "../src/rewrite/session.ts";

const [candidateBin, bin, receiptPath, evidenceRoot] = process.argv.slice(2);
assert.ok(
  candidateBin &&
    bin &&
    receiptPath &&
    evidenceRoot &&
    isAbsolute(evidenceRoot),
);
const candidateReceipt = Schema.decodeUnknownSync(
  Schema.Struct({
    identity: Schema.Struct({
      source: Schema.Literal("d9a9ef9a8f7f1c49ba309025d33016471389669f"),
      version: Schema.String,
      sha256: Schema.Struct({ cli: Schema.String, server: Schema.String }),
    }),
  }),
)(JSON.parse(readFileSync(join(candidateBin, "receipt.json"), "utf8")));
verifyDigest(join(candidateBin, "todo"), candidateReceipt.identity.sha256.cli);
verifyDigest(
  join(candidateBin, "todo-server"),
  candidateReceipt.identity.sha256.server,
);
const evidence = evidenceRoot;
const build = readRewriteBuild(bin, receiptPath);
const controller = new AbortController();
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.once(name, () => controller.abort(new Error(name)));
const signal = AbortSignal.any([
  controller.signal,
  AbortSignal.timeout(95_000),
]);
const report = (event: object) => console.log(JSON.stringify(event));
const version = `todo 0.1.0 build=${build.source} contract=`;
const profileName = "task-core";
const passphrase = randomUUID();
const cases = ["m4-2-cli-task-versions", "m2-9-task-core"] as const;
const setup = { build, profileName, passphrase, signal, report };
const candidateRoots = new Set<string>();
const candidatePorts = new Set<number>();
const loginArgv = [
  "login",
  "--profile",
  profileName,
  "--password-stdin",
  "--format",
  "json",
];

async function initialize(session: Candidate15Session) {
  const root = dirname(session.home);
  assert.equal(
    candidateRoots.has(root),
    false,
    "Candidate Scenario reused a scratch root",
  );
  candidateRoots.add(root);
  candidatePorts.add(session.port);
  report({
    role: "candidate",
    kind: "scratch-created",
    root,
    port: session.port,
  });
  const result = await session.cli(
    ["init", "--profile", profileName, "--password-stdin", "--format", "json"],
    { stdin: `${passphrase}\n`, signal },
  );
  assert.equal(result.exitCode, 0, result.stdout + result.stderr);
  assert.equal(JSON.parse(result.stdout).status, "initialized");
}

const readCredential = Schema.decodeUnknownSync(
  Schema.Struct({
    credential: Schema.NonEmptyString,
  }),
);
async function httpSetup(
  session: HttpSession,
  role: "candidate" | "rewrite",
): Promise<HttpSession> {
  const owner = await httpDriver({
    session,
    signal,
    input: {
      kind: "request",
      method: "POST",
      path: "/auth/sessions",
      json: { passphrase },
    },
  });
  assert.ok(
    owner && typeof owner === "object" && "body" in owner && "status" in owner,
  );
  assert.equal(owner.status, 200);
  const ownerCredential = readCredential(owner.body).credential;
  const token = await httpDriver({
    session,
    signal,
    input: {
      kind: "request",
      method: "POST",
      path: "/auth/tokens",
      bearer: ownerCredential,
      json: {
        name: "m29-task-writer",
        profile: profileName,
        scope: "read-write",
      },
    },
  });
  assert.ok(
    token && typeof token === "object" && "body" in token && "status" in token,
  );
  assert.equal(token.status, 200);
  const credential = readCredential(token.body).credential;
  return {
    async request(path, options) {
      const headers = new Headers(options?.headers);
      const auth = headers.get("authorization");
      if (auth === "Bearer m29-owner")
        headers.set("authorization", `Bearer ${ownerCredential}`);
      if (auth === "Bearer m29-task-writer")
        headers.set("authorization", `Bearer ${credential}`);
      const response = await session.request(path, { ...options, headers });
      writeFileSync(
        join(evidence, `http-wire-${role}.jsonl`),
        `${JSON.stringify({
          path,
          method: options?.method ?? "GET",
          status: response.status,
          headers: [...response.headers],
          body: await response.clone().text(),
        })}\n`,
        { flag: "a", mode: 0o600 },
      );
      return response;
    },
  };
}

const scenarios = await Promise.all(
  cases.map((id) =>
    loadScenario(new URL(`../scenarios/${id}.json`, import.meta.url)),
  ),
);
await withCandidate15Runner(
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
    assert.deepEqual(candidate.identity, candidateReceipt.identity);
    const outcomes = [];
    for (const scenario of scenarios) {
      const viaHttp = scenario.id === "m2-9-task-core";
      const drivers = { cli: cliDriver(), http: httpDriver };
      // The build's ordinary --version and /health are checked together inside every rewrite session.
      const identity = {
        kind: "compiled",
        source: build.source,
        sha256: {
          cli: build.sha256.cli,
          server: build.sha256.server,
        },
        version: `${version}${build.contract}`,
      } as const;
      const result = await runOracle<
        CliSession & HttpSession,
        CliSession & HttpSession
      >(scenario, {
        signal,
        candidate: {
          identity: { kind: "compiled", ...candidate.identity },
          drivers,
          withSession: (use) =>
            candidate.withSession(async (session) => {
              await initialize(session);
              if (viaHttp)
                return use({
                  cliBytes: session.cliBytes,
                  ...(await httpSetup(session, "candidate")),
                });
              const login = await session.cli(loginArgv, {
                stdin: `${passphrase}\n`,
                signal,
              });
              assert.equal(
                login.exitCode,
                0,
                `Candidate login exited ${login.exitCode}: ${login.stderr}`,
              );
              return use(session);
            }),
        },
        rewrite: {
          identity,
          drivers,
          withSession: (use, signal) =>
            withRewriteSession({ ...setup, signal }, async (session) => {
              assert.equal(session.version, identity.version);
              if (viaHttp)
                return use({
                  cliBytes: session.cliBytes,
                  ...(await httpSetup(session, "rewrite")),
                });
              const login = await session.cliBytes(loginArgv, {
                stdin: `${passphrase}\n`,
                signal,
              });
              assert.equal(
                login.exitCode,
                0,
                `Rewrite login exited ${login.exitCode}: ${login.stderrBytes}`,
              );
              return use(session);
            }),
        },
      });
      const path = join(evidence, `${scenario.id}.json`);
      writeFileSync(path, JSON.stringify(result, null, 2), {
        flag: "wx",
        mode: 0o600,
      });
      report({
        scenario: scenario.id,
        path,
        verdict: result.kind,
        candidateSteps: result.candidate.result.steps.length,
        rewriteSteps: result.rewrite.result.steps.length,
        failures: [result.candidate.result, result.rewrite.result].flatMap(
          (x) => (x.kind === "failed" ? [x.failure] : []),
        ),
        unexpected: result.differences.filter((x) => x.kind === "unexpected"),
      });
      outcomes.push(result.kind);
    }
    assert.deepEqual(outcomes, ["matched", "matched"]);
  },
);

assert.equal(candidateRoots.size, cases.length);
for (const root of candidateRoots) assert.equal(existsSync(root), false);
for (const port of candidatePorts) requireReleasedListener(port);
report({
  role: "candidate",
  kind: "scratch-released",
  roots: [...candidateRoots],
  ports: [...candidatePorts],
});

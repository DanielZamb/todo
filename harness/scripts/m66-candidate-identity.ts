import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  type CliSession,
  cliDriver,
  loadScenario,
  type OracleBuild,
  runOracle,
  withCandidate15Runner,
} from "../src/index.ts";

// M6-6. The candidate 15 bypass CLI differs from the stock candidate 15 CLI by one module (the macOS login-password check). This runs
// the same Scenario on both, each in its own scratch HOME with its own candidate 15 server, and requires the Oracle to match them:
// `--version`, `init`, `login`, `list` and a refused `login` read the same. Both binaries' sha256 values are reported.
const [stockDir, bypassDir, ...extra] = process.argv.slice(2);
if (!stockDir || !bypassDir || extra.length)
  throw new Error(
    "Usage: m66-candidate-identity.ts <stock candidate 15 bin directory> <bypass bin directory>",
  );
const scenario = await loadScenario(
  new URL("../scenarios/cli-m66-candidate-identity.json", import.meta.url),
);
const signal = AbortSignal.timeout(120_000);
const report = (value: object) =>
  process.stderr.write(`${JSON.stringify(value)}\n`);
const stopped = new Map<number, number>();
const onGroupExit = (pgid: number, remaining: number) => {
  stopped.set(pgid, remaining);
  report({ pgid, remaining });
  assert.equal(remaining, 0);
};
const sha256 = (file: string) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const digests = (directory: string) => ({
  cli: sha256(join(resolve(directory), "todo")),
  server: sha256(join(resolve(directory), "todo-server")),
});
const before = { stock: digests(stockDir), bypass: digests(bypassDir) };
// The two directories hold the same stock server and different CLIs.
assert.equal(before.stock.server, before.bypass.server);
assert.notEqual(before.stock.cli, before.bypass.cli);
report({ before });

const options = (directory: string) => ({
  binDirectory: resolve(directory),
  signal,
  onIsolation: (controls: string) => report({ controls }),
  onGroupExit,
  onListen: (pgid: number, port: number) => report({ pgid, port }),
});

type Runner = Parameters<Parameters<typeof withCandidate15Runner>[1]>[0];
const build = (role: string, runner: Runner): OracleBuild<CliSession> => ({
  identity: { kind: "compiled", ...runner.identity },
  drivers: { cli: cliDriver() },
  withSession: (use) =>
    runner.withSession(async (session) => {
      report({ role, home: session.home, health: session.health });
      return use(session);
    }),
});

const result = await withCandidate15Runner(options(stockDir), (stock) =>
  withCandidate15Runner(options(bypassDir), (bypass) =>
    runOracle(scenario, {
      signal,
      candidate: build("stock", stock),
      rewrite: build("bypass", bypass),
    }),
  ),
);
const after = { stock: digests(stockDir), bypass: digests(bypassDir) };
assert.deepEqual(after, before);
for (const [pgid, remaining] of stopped)
  assert.equal(remaining, 0, `process group ${pgid} was not empty`);
assert.equal(
  existsSync(join(process.env.HOME ?? "/nonexistent", ".todo")),
  false,
  "the real HOME must stay untouched",
);
process.stdout.write(`${JSON.stringify({ before, result }, null, 2)}\n`);
assert.equal(result.kind, "matched");

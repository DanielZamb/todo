// Runs one M6-3 HTTP Scenario on the compiled rewrite ALONE, under the §5 profile.
// usage: bun harness/scripts/m63-contract.ts <rewrite bin> <build receipt> <scenario json> <evidence dir>
// This is single-build evidence, not parity: the candidate has no route to compare. Hold the 14310 lease.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { loadScenario } from "../src/index.ts";
import { type M63Session, m63Driver } from "../src/m63-driver.ts";
import { provisionM63 } from "../src/m63-setup.ts";
import { readRewriteBuild } from "../src/rewrite/build.ts";
import { requireReleasedListener } from "../src/rewrite/process-evidence.ts";
import { withRewriteSession } from "../src/rewrite/session.ts";
import { runScenario } from "../src/scenario-runner.ts";

const [bin, receiptPath, scenarioPath, evidence] = process.argv.slice(2);
assert.ok(
  bin && receiptPath && scenarioPath && evidence,
  "usage: m63-contract.ts <rewrite bin> <build receipt> <scenario json> <evidence dir>",
);
for (const path of [bin, receiptPath, scenarioPath, evidence])
  assert.ok(isAbsolute(path), `Supply absolute paths, not ${path}`);
const build = readRewriteBuild(bin, receiptPath);
const scenarioBytes = readFileSync(scenarioPath);
const scenario = await loadScenario(scenarioPath);
const controller = new AbortController();
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.once(name, () => controller.abort(new Error(name)));
const signal = AbortSignal.any([
  controller.signal,
  AbortSignal.timeout(280_000),
]);
const report = (event: object) => console.log(JSON.stringify(event));
const profile = "m63-a";
const destination = "m63-b";
const passphrase = `Private fixture ${randomUUID()}`;
const version = `todo 0.1.0 build=${build.source} contract=${build.contract}`;
const ports = new Set<number>();

report({
  run: "m63-contract",
  scenario: scenario.id,
  scenarioSha256: createHash("sha256").update(scenarioBytes).digest("hex"),
  steps: scenario.steps.length,
  startedAt: new Date().toISOString(),
});
const result = await runScenario<M63Session>(scenario, {
  signal,
  buildRole: "rewrite",
  drivers: { http: m63Driver() },
  withSession: (use, active) =>
    withRewriteSession(
      { build, profileName: profile, passphrase, signal: active, report },
      async (session) => {
        assert.equal(session.version, version);
        ports.add(session.port);
        return use(
          await provisionM63(
            session,
            {
              role: "rewrite",
              profile,
              destination,
              passphrase,
              signal: active,
            },
            { root: session.root, database: session.database },
          ),
        );
      },
    ),
});
const out = join(evidence, `${scenario.id}.json`);
assert.equal(existsSync(out), false, "Refusing to overwrite a result");
const text = `${JSON.stringify(result)}\n`;
writeFileSync(out, text, { flag: "wx", mode: 0o600 });
for (const port of ports) requireReleasedListener(port);
report({
  verdict: result.kind,
  resultSha256: createHash("sha256").update(text).digest("hex"),
  steps: result.steps.length,
  ...(result.kind === "failed" && { failure: result.failure }),
  endedAt: new Date().toISOString(),
});
process.exit(result.kind === "passed" ? 0 : 1);

import assert from "node:assert/strict";
import { lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { Schema } from "effect";
import { digest, verifyDigest } from "../../src/rewrite/build.ts";

const sha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
const receipt = Schema.decodeUnknownSync(
  Schema.Struct({
    source: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u)),
    runtime: Schema.Literal(
      "113960c9bbaeb4c45e9d7080b2f94135a4b3c2cc285de312fb337fb834e3c34c",
    ),
    driver: sha256,
    scenario: sha256,
    dist: Schema.Record(Schema.String, sha256),
  }),
);
const scenarioPath = new URL(
  "../../scenarios/m48-electron-task-history.json",
  import.meta.url,
).pathname;

export function packageFiles(directory: string) {
  const files: Record<string, string> = {};
  function visit(path: string) {
    const stat = lstatSync(path);
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort()) visit(join(path, name));
    } else {
      assert.ok(stat.isFile(), `Unexpected stock app file kind at ${path}`);
      files[relative(directory, path)] = digest(path);
    }
  }
  visit(directory);
  return files;
}

type Artifacts = {
  runtime: string;
  dist: string;
  driver: string;
  receiptPath: string;
};

export function freezeRewriteElectron({
  source,
  runtime,
  dist,
  driver,
  receiptPath,
}: Artifacts & { source: string }) {
  const frozen = receipt({
    source,
    runtime: digest(runtime),
    driver: digest(driver),
    scenario: digest(scenarioPath),
    dist: packageFiles(dist),
  });
  writeFileSync(receiptPath, `${JSON.stringify(frozen, null, 2)}\n`, {
    flag: "wx",
    mode: 0o600,
  });
}

export function readRewriteElectron({
  runtime,
  dist,
  driver,
  receiptPath,
}: Artifacts) {
  const frozen = receipt(JSON.parse(readFileSync(receiptPath, "utf8")));
  const verify = () => {
    verifyDigest(runtime, frozen.runtime);
    verifyDigest(driver, frozen.driver);
    verifyDigest(scenarioPath, frozen.scenario);
    assert.deepEqual(packageFiles(dist), frozen.dist);
  };
  verify();
  return { frozen, verify, scenarioPath };
}

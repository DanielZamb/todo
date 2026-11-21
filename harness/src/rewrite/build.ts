import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { Schema } from "effect";

const sha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
const receipt = Schema.decodeUnknownSync(
  Schema.Struct({
    source: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u)),
    major: Schema.Literal(1),
    contract: sha256,
    sha256: Schema.Struct({ cli: sha256, server: sha256, engine: sha256 }),
  }),
);

export function digest(path: string) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function verifyDigest(path: string, expected: string) {
  if (digest(path) !== expected)
    throw new Error(`SHA-256 mismatch for ${path}`);
}

export function readRewriteBuild(bin: string, receiptPath: string) {
  if (!isAbsolute(bin) || !isAbsolute(receiptPath))
    throw new Error("Supply the absolute bin directory and build receipt path");
  const identity = receipt(JSON.parse(readFileSync(receiptPath, "utf8")));
  const cli = join(bin, "todo");
  const server = join(bin, "todo-server");
  const engine = join(bin, "libtodo-sqlite3.dylib");
  const verify = () => {
    verifyDigest(cli, identity.sha256.cli);
    verifyDigest(server, identity.sha256.server);
    verifyDigest(engine, identity.sha256.engine);
  };
  verify();
  return { ...identity, cli, server, engine, verify };
}

export type RewriteBuild = ReturnType<typeof readRewriteBuild>;

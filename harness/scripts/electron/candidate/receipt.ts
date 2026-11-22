import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { readBuildVersion } from "./receipt-version.ts";

// Writes the build receipt the rewrite session reads (harness/src/rewrite/build.ts) from a directory holding
// the compiled `todo`, `todo-server` and `libtodo-sqlite3.dylib`: their digests, and the source commit and
// contract id the CLI prints for `--version`. The CLI runs under the section 5 profile in a scratch HOME
// (receipt-version.ts), never under the real one. Usage: bun receipt.ts <bin directory> <receipt path>
const [bin, out] = process.argv.slice(2);
assert.ok(
  bin && out && isAbsolute(bin) && isAbsolute(out),
  "Pass the absolute bin directory and receipt path",
);
const sha = (name: string) =>
  createHash("sha256")
    .update(readFileSync(join(bin, name)))
    .digest("hex");
const version = await readBuildVersion(bin);
const match = /build=([0-9a-f]{40}) contract=([0-9a-f]{64})/u.exec(version);
assert.ok(match, `Unexpected version line: ${version}`);
writeFileSync(
  out,
  `${JSON.stringify({ source: match[1], major: 1, contract: match[2], sha256: { cli: sha("todo"), server: sha("todo-server"), engine: sha("libtodo-sqlite3.dylib") } }, null, 2)}\n`,
  { mode: 0o600, flag: "wx" },
);

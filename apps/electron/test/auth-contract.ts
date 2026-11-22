import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { CONTRACT_ID } from "@todo/contract";

// The server must speak the contract this checkout publishes: the contract ID is the package's, and the OpenAPI bytes are
// the committed document (`pnpm --filter @todo/contract openapi:check` keeps it equal to the generated one). The scratch
// suite used to pin both as literals, and a contract change left every case that seeds unable to run (P2 006fa67f).
export async function publishedContract() {
  const document = await readFile(
    new URL("../../../packages/contract/openapi.json", import.meta.url),
  );
  return {
    contract: CONTRACT_ID,
    document: createHash("sha256").update(document).digest("hex"),
    operations: Object.values(
      (JSON.parse(document.toString("utf8")) as { paths: object }).paths,
    ).reduce((count, methods) => count + Object.keys(methods).length, 0),
  };
}

export function assertServedContract(
  served: { contract: string; documentSha256: string },
  expected: { contract: string; document: string },
) {
  assert.equal(
    served.contract,
    expected.contract,
    "The server speaks another contract than this checkout publishes",
  );
  assert.equal(
    served.documentSha256,
    expected.document,
    "The server serves another OpenAPI document than this checkout publishes",
  );
}

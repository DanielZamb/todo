import assert from "node:assert/strict";
import { compareTaskVersions } from "../fixtures/m1-9/controlled-versions.ts";

const matched = await compareTaskVersions("normal");
assert.equal(matched.kind, "matched");
assert.equal(matched.differences.length, 12);
assert.equal(matched.unwitnessed.length, 0);
assert.equal(matched.candidate.result.evidence?.length, 1);
assert.equal(matched.rewrite.result.evidence?.length, 1);

const wrongVersion = await compareTaskVersions("wrong-version");
assert.equal(wrongVersion.kind, "different");
assert.equal(wrongVersion.unwitnessed.length, 9);

const wrongHistory = await compareTaskVersions("wrong-history");
assert.equal(wrongHistory.kind, "different");
assert.deepEqual(
  wrongHistory.differences.filter(({ kind }) => kind === "unexpected"),
  [
    {
      step: "history",
      path: "/body/0/event/after/row_version",
      kind: "unexpected",
      candidate: { kind: "value", value: 2 },
      rewrite: { kind: "value", value: 3 },
    },
  ],
);
const retainedAliases = await compareTaskVersions("retained-aliases");
assert.equal(retainedAliases.kind, "different");
assert.equal(retainedAliases.unwitnessed.length, 1);

const wrongStatus = await compareTaskVersions("wrong-status");
assert.equal(wrongStatus.kind, "different");
assert.equal(wrongStatus.unwitnessed.length, 3);

console.log(
  JSON.stringify({
    matched,
    wrongVersion,
    wrongHistory,
    retainedAliases,
    wrongStatus,
    releasedRoots: 10,
  }),
);

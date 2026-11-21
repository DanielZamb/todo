import assert from "node:assert/strict";
import { replacement } from "../test/intent-recovery.ts";

assert.equal(process.argv[2], "replacement");
await replacement(assert.deepStrictEqual);
console.log(
  "Replacement Bootstrap G:11 kept G:12 pending. Patch G:12 settled it once.",
);

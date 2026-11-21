import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { runGroup } from "../../../harness/src/process-group.ts";

const root = "apps/electron/src/search";
const env = Object.fromEntries(
  Object.entries(process.env).flatMap<[string, string]>(([key, value]) =>
    value === undefined ? [] : [[key, value]],
  ),
);
const rules = [
  {
    name: "literal-words",
    file: `${root}/search-input.ts`,
    before: 'join(" ");',
    after: 'join(" ").trimStart();',
    witness: "original UTF-16 slices",
  },
  {
    name: "one-replacement",
    file: `${root}/search-input.ts`,
    before: " || result.filter.predicates.length !== 1",
    after: "",
    witness: "invalid replacement",
  },
  {
    name: "authorized-id-suggestions",
    file: `${root}/search-input.ts`,
    before: 'predicate: { kind: "ProjectId", id },',
    after: 'predicate: { kind: "ProjectName", name: id },',
    witness: "id-backed suggestions",
  },
  {
    name: "original-match-range",
    file: `${root}/match-text.tsx`,
    before: "text.slice(start, end)",
    after: "text.slice(start + 1, end)",
    witness: "original Unicode",
  },
];

for (const rule of rules) {
  const original = readFileSync(rule.file, "utf8");
  assert.equal(original.split(rule.before).length, 2);
  const changed = original.replace(rule.before, rule.after);
  try {
    writeFileSync(rule.file, changed);
    const test = await runGroup(
      ["pnpm", "--dir", `${process.cwd()}/apps/electron`, "test", "search"],
      {
        cwd: process.cwd(),
        env,
        timeoutMs: 20_000,
      },
    );
    assert.equal(test.exitCode, 1, test.stdout + test.stderr);
    assert.ok(test.stdout.includes(rule.witness), test.stdout + test.stderr);
    console.log(
      JSON.stringify({
        rule: rule.name,
        source_sha256: createHash("sha256").update(changed).digest("hex"),
        exit: test.exitCode,
        witness: rule.witness,
      }),
    );
  } finally {
    writeFileSync(rule.file, original);
  }
}

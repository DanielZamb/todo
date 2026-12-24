import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { runGroup } from "../../../harness/src/process-group.ts";

const tracker = "intents.ts";
const sync = "profile-sync.ts";
type Rule = readonly [
  test: string,
  file: string,
  original: string | RegExp,
  mutant: string,
];
const rules = {
  "publish-pending": ["ordering", tracker, "              publish();", ""],
  "minimum-seq": ["ordering", tracker, " && through.seq >= position.seq", ""],
  "exact-cut": [
    "ordering",
    tracker,
    "through.seq >= position.seq",
    "through.seq > position.seq",
  ],
  "same-generation": [
    "replacement",
    tracker,
    "through.generation === position.generation && ",
    "",
  ],
  "late-response-cut": [
    "ordering",
    tracker,
    / {6}const through = getThrough\(\);\n {6}if \(through && covers\(through, position\)\)\n {8}return settled\(intent, position\);\n/u,
    "",
  ],
  "empty-patch": [
    "ordering",
    sync,
    "              intents.advance(next.through, false);",
    "              if (next.tasks !== before.tasks) intents.advance(next.through, false);",
  ],
  "bootstrap-covered": [
    "replacement",
    sync,
    "              intents.advance(envelope.through, true);",
    "              intents.advance({ ...envelope.through, seq: 0 }, true);",
  ],
  "bootstrap-unmatchable": [
    "replacement",
    tracker,
    "} else if (bootstrap && position?.generation !== through.generation) {",
    "} else if (false) {",
  ],
  "lower-bootstrap": [
    "replacement",
    tracker,
    "} else if (bootstrap && position?.generation !== through.generation) {",
    "} else if (bootstrap) {",
  ],
  "retired-reply": [
    "replacement",
    tracker,
    / {6}scope.commit\(\(\) => \{([\s\S]*?)\n {6}\}\);/u,
    "      (() => {$1\n      })();",
  ],
  "retired-admission": [
    "replacement",
    tracker,
    / {12}const admitted = scope.commit\(\(\) => \{([\s\S]*?)\n {12}\}\);/u,
    "            const admitted = (() => {$1\n              return true;\n            })();",
  ],
  "epoch-clear": [
    "oldScope",
    sync,
    'intents.clear("stale_scope");',
    'intents.clear("unknown");',
  ],
  "current-task": [
    "refusalAndLoss",
    tracker,
    'current: conflict._tag === "Some" ? conflict.value.latest : null,',
    "current: null,",
  ],
  "no-retry": [
    "refusalAndLoss",
    tracker,
    "      complete(() => refusal(error, intent));",
    "      if (error instanceof HttpRefusal && error.status === 409) await scope.request(call, options).catch(() => {});\n      complete(() => refusal(error, intent));",
  ],
  "no-position": [
    "refusalAndLoss",
    tracker,
    "      if (!position) return unknown(intent);",
    "      if (!position) return settled(intent, { generation: 'G', seq: 11 });",
  ],
  "lost-outcome": [
    "refusalAndLoss",
    tracker,
    '      "write_outcome_unknown",\n',
    "",
  ],
  "own-trace-only": [
    "ordering",
    tracker,
    "          position.seq === next.seq",
    "          position.seq >= next.seq",
  ],
  "terminal-scope": [
    "terminal",
    sync,
    "    closeScope();\n    intents.clear",
    "    intents.clear",
  ],
} satisfies Record<string, Rule>;

const [scratch, name] = process.argv.slice(2);
if (scratch === "list") {
  console.log(Object.keys(rules).join("\n"));
} else {
  assert.ok(scratch && name);
  const root = realpathSync(scratch);
  assert.ok(basename(root).startsWith("m36-mutants."));
  const rule = Object.entries(rules).find(([key]) => key === name)?.[1];
  assert.ok(rule, `Unknown rule ${name}`);
  const [test, file, original, mutant] = rule;
  const source = join(root, "packages/client-core/src", file);
  const before = readFileSync(source, "utf8");
  const after = before.replace(original, mutant);
  assert.notEqual(after, before, `Rule ${name} did not change ${file}`);
  writeFileSync(source, after);
  try {
    const result = await runGroup(
      [
        "pnpm",
        "--filter",
        "@todo/client-core",
        "test",
        "test/intents.test.ts",
        "-t",
        test,
      ],
      {
        cwd: root,
        env: {
          HOME: process.env.HOME ?? "",
          USERPROFILE: process.env.USERPROFILE ?? process.env.HOME ?? "",
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          TMPDIR: process.env.TMPDIR ?? "/tmp",
        },
        timeoutMs: 15_000,
      },
    );
    console.log(result.stdout);
    console.error(result.stderr);
    console.log(
      JSON.stringify({
        name,
        test,
        file,
        sha256: createHash("sha256").update(after).digest("hex"),
        exit: result.exitCode,
        signal: result.signal,
      }),
    );
    assert.equal(result.exitCode, 1);
    assert.match(`${result.stdout}\n${result.stderr}`, /AssertionError/u);
  } finally {
    writeFileSync(source, before);
  }
}

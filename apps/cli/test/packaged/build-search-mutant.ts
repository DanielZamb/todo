import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { runGroup } from "../../../../harness/src/process-group.ts";

const rules = new Map<
  string,
  {
    file: string;
    before: string;
    after: string;
    instrument?: boolean;
  }
>([
  [
    "strict-words",
    {
      file: "apps/cli/src/list-input.ts",
      before: "if (typed && !typed.ok) {",
      after: "if (false && typed && !typed.ok) {",
    },
  ],
  [
    "every-tag",
    {
      file: "apps/cli/src/list-input.ts",
      before: "extraTags = rest.map((tag) => decode({ tag }));",
      after: "extraTags = [];",
    },
  ],
  [
    "list-graph",
    {
      file: "packages/client-core/src/query/task-query.ts",
      before: 'view.kind === "list"\n        ? enrichTaskListRows(',
      after: 'false && view.kind === "list"\n        ? enrichTaskListRows(',
    },
  ],
  [
    "meter-before-planning",
    {
      file: "packages/client-core/src/query/task-query.ts",
      before: "          tasks,\n          text,",
      after:
        '          tasks: view.kind === "list" ? filterListView(tasks, view.flags ?? {}, clock) : tasks,\n          text,',
    },
  ],
  [
    "drain-disposition",
    {
      file: "apps/cli/src/trace.ts",
      before: "      interaction?.end(outcome);\n    },\n    end(",
      after: '      interaction?.end("completed");\n    },\n    end(',
      instrument: true,
    },
  ],
  [
    "oracle-match-range",
    {
      file: "apps/cli/src/task-reads.ts",
      before: "view: taskView(task, cut.catalog),",
      after:
        "view: taskView({ ...task, ...(task.search_matches && { search_matches: task.search_matches.map((match) => ({ ...match, start: match.start + 1 })) }) }, cut.catalog),",
    },
  ],
]);

const name = process.argv[2] ?? "";
const rule = rules.get(name);
assert.ok(rule, `Unknown search rule ${name}.`);
const output = resolve(".scratch/bin/m52-mutant");
assert.ok(!existsSync(output), "Release the previous mutant first.");
const original = readFileSync(rule.file, "utf8");
assert.equal(
  original.split(rule.before).length,
  2,
  "Rule needs one exact anchor.",
);
const changed = original.replace(rule.before, rule.after);
const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
const env = Object.fromEntries(
  Object.entries(process.env).flatMap<[string, string]>(([key, value]) =>
    value === undefined ? [] : [[key, value]],
  ),
);
try {
  writeFileSync(rule.file, changed);
  const result = await runGroup(
    [
      process.execPath,
      "scripts/compile.ts",
      rule.instrument
        ? "apps/cli/test/packaged/interaction-cli.ts"
        : "apps/cli/src/main.ts",
      output,
    ],
    { cwd: process.cwd(), env, timeoutMs: 20_000 },
  );
  assert.equal(result.exitCode, 0, result.stderr);
  process.stdout.write(
    `${JSON.stringify({
      rule: name,
      source_sha256: hash(changed),
      binary_sha256: hash(readFileSync(output)),
      compile_exit: result.exitCode,
    })}\n`,
  );
} finally {
  writeFileSync(rule.file, original);
}

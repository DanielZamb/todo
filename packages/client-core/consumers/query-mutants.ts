import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { sandboxExec } from "../../../harness/src/isolation.ts";
import { runGroup } from "../../../harness/src/process-group.ts";

const query = "packages/client-core/src/query/";
const evaluation = `${query}task-query.ts`;
const input = `${query}query-input.ts`;
const prepared = `${query}prepared-fields.ts`;
type Mutant = readonly [
  file: string,
  test: string,
  proof: string,
  before: string | RegExp,
  after: string,
];
const rules: Record<string, Mutant> = {
  "binary-id": [
    evaluation,
    "SQLite BINARY",
    "binaryOrder",
    "return binaryIdOrder(cut.tasks.keys());",
    "return [...cut.tasks.keys()].sort();",
  ],
  "typed-filter": [
    evaluation,
    "Unicode and typed words",
    "typedWords",
    "        filter,\n",
    "",
  ],
  "strict-parser": [
    input,
    "Unicode and typed words",
    "typedWords",
    "const parsed = parseTaskFilter(input.source);",
    "const parsed = parseMixedTaskQuery(input.source);",
  ],
  "list-today": [
    evaluation,
    "List and Catalog Today",
    "planningStages",
    "tasks: filterListView(matches, view.flags ?? {}, clock),",
    "tasks: matches,",
  ],
  "list-work": [
    evaluation,
    "search meter before List",
    "stageMeter",
    "const tasks = selection.candidates;",
    'const tasks = view.kind === "list" ? filterListView(selection.candidates, view.flags ?? {}, clock) : selection.candidates;',
  ],
  "catalog-work": [
    evaluation,
    "search meter before List",
    "stageMeter",
    "const tasks = selection.candidates;",
    'const tasks = view.kind === "catalog" ? filterTaskCandidates(input) : selection.candidates;',
  ],
  "patch-preparation": [
    "packages/client-core/src/profile-sync.ts",
    "same-Generation Patch",
    "patchFields",
    /\s*await queries\.prepare\(\s*envelope\.tasks\.upserted,\s*envelope\.tasks\.removed,\s*\{ signal, trace \},\s*\);/,
    "",
  ],
  "prepared-count": [
    prepared,
    "bounds and updates",
    "preparedFields",
    "entries.size >= limits.fields ||",
    "",
  ],
  "prepared-change": [
    prepared,
    "bounds and updates",
    "preparedFields",
    "if (entries.get(id)?.source === source) continue;",
    "if (entries.has(id)) continue;",
  ],
  "prepared-remove": [
    prepared,
    "bounds and updates",
    "preparedFields",
    /for \(const id of ids\)\s*for \(const field of fields\) remove\(key\(id, field\)\);/,
    "void ids;",
  ],
  "prepared-work": [
    "packages/domain/src/task-query/search/match-task.ts",
    "cold, partially prepared",
    "searchPaths",
    "execution.work.preparedUnits += prepared.preparedUnits;",
    'if (typeof value === "string") execution.work.preparedUnits += prepared.preparedUnits;',
  ],
  "cut-publication": [
    evaluation,
    "active query changes Profile",
    "scopeChange",
    /\s*if \(cut !== current\) throw staleCut\(\);\s*if \(active !== lifetime \|\| lifetime\.signal\.aborted\)\s*throw runtimeFailure\([\s\S]*?\);\s*options\.publish/,
    "\n        options.publish",
  ],
  "obsolete-search": [
    evaluation,
    "cancels an obsolete search",
    "superseded",
    "      active?.close();\n      const lifetime",
    "      const lifetime",
  ],
  "input-scheduling": [
    evaluation,
    "cancels an obsolete search",
    "superseded",
    "        await nextQueryTurn(lifetime.signal);\n",
    "",
  ],
};

const [name, sandboxRoot, outputRoot] = process.argv.slice(2);
if (name === "list") {
  console.log(Object.keys(rules).join("\n"));
} else {
  assert.ok(name && sandboxRoot && outputRoot);
  const rule = rules[name];
  assert.ok(rule);
  await runRule(rule, name, sandboxRoot, outputRoot);
}

async function runRule(
  [file, test, proof, before, after]: Mutant,
  name: string,
  sandboxRoot: string,
  outputRoot: string,
) {
  const root = realpathSync(process.cwd());
  const temp = realpathSync(
    execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
      encoding: "utf8",
    }).trim(),
  );
  assert.equal(dirname(root), temp);
  assert.ok(basename(root).startsWith("m39-source."));
  assert.equal(dirname(realpathSync(outputRoot)), temp);
  assert.ok(basename(outputRoot).startsWith("m39-mutant."));
  const target = join(root, file);
  const original = readFileSync(target, "utf8");
  const replacement = original.replace(before, after);
  assert.notEqual(replacement, original, name);
  const binary = join(outputRoot, "query-mutant");
  const env = {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: join(sandboxRoot, "h"),
    USERPROFILE: join(sandboxRoot, "h"),
    TMPDIR: join(sandboxRoot, "t"),
  };
  const evidence = (pgid: number, live: number, zombies: number) =>
    console.log(JSON.stringify({ pgid, live, zombies }));
  const options = { cwd: root, env, timeoutMs: 30_000, evidence };
  writeFileSync(target, replacement);
  try {
    const vitest = await runGroup(
      [
        "pnpm",
        "--filter",
        "@todo/client-core",
        "test",
        "test/task-query.test.ts",
        "-t",
        test,
      ],
      options,
    );
    for (const item of [vitest.stdout, vitest.stderr])
      process.stdout.write(item);
    assert.equal(vitest.exitCode, 1);
    assert.match(vitest.stdout + vitest.stderr, /AssertionError/);
    const build = await runGroup(
      [
        "bun",
        "scripts/compile.ts",
        "packages/client-core/consumers/query-proof.ts",
        binary,
      ],
      { ...options, env: { ...env, HOME: homedir(), USERPROFILE: homedir() } },
    );
    process.stdout.write(build.stdout);
    process.stderr.write(build.stderr);
    assert.equal(build.exitCode, 0);
    const sha256 = execFileSync("shasum", ["-a", "256", binary], {
      encoding: "utf8",
    }).split(/\s/u)[0];
    const compiled = await runGroup(
      [
        sandboxExec,
        "-f",
        join(sandboxRoot, "isolation.sb"),
        binary,
        "controlled",
        proof,
      ],
      { ...options, cwd: env.HOME },
    );
    process.stdout.write(compiled.stdout);
    process.stderr.write(compiled.stderr);
    console.log(
      JSON.stringify({
        rule: name,
        sha256,
        vitest: vitest.exitCode,
        build: build.exitCode,
        compiled: compiled.exitCode,
      }),
    );
    assert.equal(compiled.exitCode, 1);
    assert.match(compiled.stderr, /AssertionError/);
  } finally {
    writeFileSync(target, original);
  }
}

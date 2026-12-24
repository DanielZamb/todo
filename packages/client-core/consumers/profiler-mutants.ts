import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { runGroup } from "../../../harness/src/process-group.ts";

const overlap = "explicit endpoints";
const faults = "observer failure";
const clock = "stage clocks";
const sync = "remote Patch and Reset";
const startup = "typed startup and stdout";
const tracker = "client-profiler.ts";
const rules = {
  "request-id": [
    overlap,
    tracker,
    "request_id: DiagnosticRequestId.make(crypto.randomUUID()),",
    "request_id: DiagnosticRequestId.make(inputSpan),",
  ],
  "model-as-result": [
    overlap,
    tracker,
    "      }: ModelPublication) {",
    '      }: ModelPublication) {\n        emit({ name: "ui.result.committed", duration_ms: 0, outcome: "completed", render_stage: "layout_complete", correct: true }, trace, owner);',
  ],
  "late-result": [
    overlap,
    tracker,
    "          ended ||\n          committed ||",
    "          committed ||",
  ],
  "duplicate-result": [overlap, tracker, "        committed = true;", ""],
  "observer-throw": [
    faults,
    tracker,
    "} catch {\n      // Diagnostics cannot replace application work.",
    "} catch (error) {\n      throw error;",
  ],
  "observer-rejection": [
    faults,
    tracker,
    "void Promise.resolve(delivered).catch(() => {});",
    "void Promise.resolve(delivered);",
  ],
  "missing-input": [
    clock,
    tracker,
    "const input = timestamp();",
    "const input = timestamp() ?? 0;",
  ],
  "opening-bootstrap": [
    sync,
    "profile-sync.ts",
    '                openingTrace,\n                "sync_bootstrap",',
    '                undefined,\n                "sync_bootstrap",',
  ],
  "ambient-patch": [
    sync,
    "intents.ts",
    "          position.seq === next.seq",
    "          position.seq >= next.seq",
  ],
  "ambient-reset": [
    sync,
    "profile-sync.ts",
    '                undefined,\n                "sync_reset",',
    '                options.trace,\n                "sync_reset",',
  ],
  "stage-twice": [startup, tracker, "          finished = true;", ""],
  "model-marker": [
    startup,
    tracker,
    "          !endpointStages.includes(render_stage) ||\n",
    "",
  ],
  "cancelled-marker": [
    startup,
    tracker,
    "!renderedOutcomes.includes(outcome)",
    "false",
  ],
} satisfies Record<string, readonly [string, string, string, string]>;

const [scratch, rule] = process.argv.slice(2);
if (scratch === "list") {
  console.log(Object.keys(rules).join("\n"));
} else {
  assert.ok(scratch && rule);
  const root = realpathSync(scratch);
  assert.ok(basename(root).startsWith("m38-mutants."));
  assert.equal(dirname(root), realpathSync(process.env.TMPDIR ?? "/tmp"));
  const chosen = Object.entries(rules).find(([name]) => name === rule)?.[1];
  assert.ok(chosen, `Unknown rule ${rule}`);
  const [test, file, original, replacement] = chosen;
  const source = join(root, "packages/client-core/src", file);
  const before = readFileSync(source, "utf8");
  assert.equal(
    before.split(original).length,
    2,
    `Expected one copy of ${rule}`,
  );
  const after = before.replace(original, replacement);
  writeFileSync(source, after);
  try {
    const result = await runGroup(
      [
        "pnpm",
        "--filter",
        "@todo/client-core",
        "test",
        "test/client-profiler.test.ts",
        "-t",
        test,
      ],
      {
        cwd: root,
        env: {
          HOME: process.env.HOME ?? "",
          USERPROFILE: process.env.USERPROFILE ?? process.env.HOME ?? "",
          NO_COLOR: "1",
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
        rule,
        sha256: createHash("sha256").update(after).digest("hex"),
        exit: result.exitCode,
        signal: result.signal,
      }),
    );
    assert.equal(result.exitCode, 1);
    assert.match(
      `${result.stdout}\n${result.stderr}`,
      /AssertionError|Error: (async )?observer failure/u,
    );
  } finally {
    writeFileSync(source, before);
  }
}

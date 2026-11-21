import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const app = resolve(import.meta.dirname, "../..");
const evidence = resolve(app, "../../.scratch/evidence/M4-1/mutants");
mkdirSync(evidence, { recursive: true });

const rules = [
  [
    "argv-delimiter",
    "argv",
    'arg === undefined || arg === "--"',
    "arg === undefined",
    "keeps argv boundaries",
  ],
  [
    "argv-single-dash",
    "argv",
    'if (next.startsWith("-"))',
    "if (false)",
    "keeps argv boundaries",
  ],
  [
    "format-duplicate",
    "argv",
    "if (formats.length > 1)",
    "if (false)",
    "refuses two formats",
  ],
  [
    "empty-selector",
    "argv",
    'if (flags.get(selector)?.includes(""))',
    "if (false)",
    "explicitly empty",
  ],
  [
    "ambiguous-value",
    "argv",
    "if (ambiguous)",
    "if (false)",
    "long-flag-looking",
  ],
  [
    "exclusive-routing",
    "argv",
    'if (enabled("--direct") && enabled("--require-server"))',
    "if (false)",
    "two enabled routing",
  ],
  [
    "error-details",
    "output",
    "...(details && { details }),",
    "",
    "shared refusal",
  ],
  [
    "unknown-short-flag",
    "argv",
    'if (format === "json" && unknownShort)',
    "if (false)",
    "unknown short flags",
  ],
  [
    "terminal-control",
    "output",
    "safe += unsafe ?",
    "safe += false ?",
    "escapes terminal controls",
  ],
  [
    "schema-discovery",
    "reference",
    "commands: [...schemas.keys()].sort(),",
    "commands: [],",
    "publishes the status",
  ],
  [
    "manual-db-default",
    "reference",
    "then ~/.todo/todo.db",
    "then ~/.todo/db.sqlite",
    "real local database default",
  ],
  [
    "db-precedence",
    "server-host",
    "if (db) return resolve(db);",
    "if (db) return resolve(configured ?? db);",
    "preserves candidate override precedence",
  ],
  [
    "socket-frame",
    "unix-exchange",
    "socket.end(frame);",
    "socket.end();",
    "handles a initialized reply",
  ],
  [
    "socket-no-reply",
    "unix-exchange",
    "if (bytes === 0)",
    "if (false)",
    "handles a lost reply",
  ],
  [
    "trace-join",
    "trace",
    "observe(result.value, { trace_id, action_id });",
    "observe(result.value, undefined);",
    "same Trace",
  ],
] as const;

for (const [rule, module, before, after, test] of rules) {
  const path = join(app, "src", `${module}.ts`);
  const original = readFileSync(path, "utf8");
  assert.equal(original.split(before).length, 2, rule);
  const mutant = original.replace(before, after);
  const sha256 = createHash("sha256").update(mutant).digest("hex");
  try {
    writeFileSync(path, mutant);
    const replay = Bun.spawnSync(
      [
        "pnpm",
        "--dir",
        app,
        "exec",
        "bun",
        "--bun",
        "./node_modules/vitest/vitest.mjs",
        "run",
        "-t",
        test,
      ],
      { cwd: app, timeout: 7000, stdout: "pipe", stderr: "pipe" },
    );
    const transcript = `${replay.stdout.toString()}${replay.stderr.toString()}`;
    writeFileSync(join(evidence, `${rule}.log`), transcript);
    const chosen = transcript
      .split("\n")
      .find((line) =>
        /AssertionError:|Error: expected .*to throw|RangeError .*bounds/u.test(
          line,
        ),
      );
    assert.equal(replay.exitCode, 1, rule);
    assert(transcript.includes(test), rule);
    assert(chosen, rule);
    console.log(
      JSON.stringify({
        rule,
        sha256,
        exitCode: replay.exitCode,
        assertion: chosen.trim(),
      }),
    );
  } finally {
    writeFileSync(path, original);
  }
}

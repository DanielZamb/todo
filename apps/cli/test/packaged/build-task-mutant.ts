import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { runGroup } from "../../../../harness/src/process-group.ts";

const rules = {
  "add-attachments": [
    "task-writes",
    "attachments: attached,",
    "...(attached.length > 0 && { attachments: attached }),",
  ],
  "edit-project": [
    "task-writes",
    "return current ? { ...changes, project_id: current.project_id } : changes;",
    "return changes;",
  ],
  "edit-missing": [
    "task-writes",
    "if (error instanceof HttpRefusal && Schema.is(NotFound)(error.body))\n        return undefined;\n      throw error;",
    "throw error;",
  ],
  "schema-error": [
    "reference",
    '["error", CliErrorResponse]',
    '["error", ErrorResponse]',
  ],
  attachments: [
    "task-output",
    "(attachments ?? []).map((attachment) => ({",
    "attachments?.map((attachment) => ({",
  ],
  version: [
    "task-writes",
    "return Version.make(expected);",
    "return Version.make(1);",
  ],
  "version-required": [
    "task-writes",
    "if (Number.isSafeInteger(expected) && expected > 0)\n    return Version.make(expected);",
    "if (true) return Version.make(expected || 1);",
  ],
  "conflict-guidance": [
    "task-scope",
    "describeTaskConflict(conflict.value).message",
    '"stale Version"',
  ],
  "history-snapshot": [
    "task-output",
    "json({ generated_at: generatedAt(), entries })",
    "json({ generated_at: generatedAt(), entries: entries.map((entry) => entry.event.kind === 'TaskEdited' ? { ...entry, event: { ...entry.event, after: { ...entry.event.after, row_version: undefined } } } : entry) })",
  ],
  preview: ["task-writes", "dry_run: input.dryRun,", "dry_run: false,"],
  dependency: [
    "task-writes",
    "...(depends_on.value.length > 0 && {",
    "...(false && {",
  ],
  "stdin-first-line": [
    "passphrase",
    'firstLine.toString("utf8").trim()',
    'input.toString("utf8").trim()',
  ],
  "credential-precedence": [
    "session-files",
    "selection.credentialProfile ?? selection.profile",
    "selection.profile",
  ],
  "credential-database": [
    "session-files",
    `\`${"$"}{database}.credentials\``,
    `\`${"$"}{database.replace(/b\\.db$/u, "a.db")}.credentials\``,
  ],
  "credential-mode": [
    "session-files",
    'flag: "wx", mode: 0o600',
    'flag: "wx", mode: 0o644',
  ],
  "profile-before-save": [
    "session-commands",
    "await local.initialize(",
    "selectedSession(local.database, cfg).save(issued.credential);\n            await local.initialize(",
  ],
  "signout-failure": [
    "session-commands",
    "(api) => api.credentials.signOut(),\n            host.trace.request(),\n          );",
    "(api) => api.credentials.signOut(),\n            host.trace.request(),\n          ).finally(() => file.remove(credential));",
  ],
  "implicit-logout": [
    "session-commands",
    "if (Option.isNone(cfg.credentialProfile) && !file.exists()) return;",
    "",
  ],
  "quickadd-deferred": [
    "task-writes",
    'if (Option.isSome(input.parse)) throw unavailable("quickAdd");',
    "",
  ],
  "recurrence-deferred": [
    "task-input",
    'if (isEdit || recurrence.value !== "") throw unavailable("recurrence");',
    "",
  ],
  "purge-deferred": [
    "task-writes",
    "if (input.force)\n          return yield* Effect.fail(",
    "if (false)\n          return yield* Effect.fail(",
  ],
  "stdout-drain": [
    "program",
    "if (stream === process.stdout) trace.drained(result);",
    "if (stream === process.stdout) trace.end(result);",
  ],
} as const;

const key = process.argv[2];
assert(key && Object.hasOwn(rules, key));
const [module, before, after] = rules[key as keyof typeof rules];
const worktree = resolve(import.meta.dirname, "../../../..");
const out = resolve(worktree, ".scratch/bin/m42-mutant");
assert(!existsSync(out), "release the previous closed mutant before building");
const file = resolve(worktree, "apps/cli/src", `${module}.ts`);
const original = readFileSync(file, "utf8");
assert.equal(original.split(before).length, 2);
const mutant = original.replace(before, after);
const sha = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
try {
  writeFileSync(file, mutant);
  const entry =
    key === "stdout-drain"
      ? "apps/cli/test/packaged/interaction-cli.ts"
      : "apps/cli/src/main.ts";
  const result = await runGroup(
    [
      "pnpm",
      "--dir",
      worktree,
      "exec",
      "bun",
      "scripts/compile.ts",
      entry,
      out,
    ],
    {
      cwd: worktree,
      env: Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] => entry[1] !== undefined,
        ),
      ),
      timeoutMs: 35000,
    },
  );
  assert.equal(result.exitCode, 0, result.stderr);
  console.log(
    JSON.stringify({
      key,
      compilerExit: result.exitCode,
      sourceSha256: sha(mutant),
      binarySha256: sha(readFileSync(out)),
    }),
  );
} finally {
  writeFileSync(file, original);
}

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
  "quick-add-override": [
    "task-writes",
    "              ...changes,\n              ...(draft && {\n                tag_names:",
    "              ...changes,\n              ...(draft && {\n                due_at: changes.due_at ?? draft.due_at,\n                scheduled_at: changes.scheduled_at ?? draft.scheduled_at,\n                tag_names:",
  ],
  "quick-add-tag-order": [
    "task-writes",
    "tag_names: [...draft.tags, ...(changes.tag_names ?? [])],",
    "tag_names: [...(changes.tag_names ?? []), ...draft.tags],",
  ],
  "quick-add-parse-first": [
    "task-writes",
    "? prepare(await quickDraft(host, scope, source.payload))",
    "? (taskChanges(input), prepare(await quickDraft(host, scope, source.payload)))",
  ],
  "quick-add-recurrence-precedence": [
    "task-writes",
    '            return { kind: "parse", payload: parsed.value } as const;',
    '            if (Option.isSome(input.recurrence)) prepare({ title: "Fixture", due_at: null, scheduled_at: null, priority: "P3", tags: [], project: null });\n            return { kind: "parse", payload: parsed.value } as const;',
  ],
  "quick-add-422": [
    "task-writes",
    "      throw invalidArgs(error.body.message);",
    "      throw error;",
  ],
  "quick-add-read-interruption": [
    "task-writes",
    "      throw serverRequired();",
    "      throw error;",
  ],
  "quick-add-create-retry": [
    "task-writes",
    "              );\n              return renderTask(",
    "              ).catch(() => scope.request((api, profile) => api.tasks.create({ params: { profile }, payload: task }), host.trace.request()));\n              return renderTask(",
  ],
  "quick-add-clock": [
    "task-writes",
    "now: generatedAt(),",
    'now: "2000-01-01T00:00:00Z",',
  ],
  "quick-add-zone": [
    "task-writes",
    "time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,",
    'time_zone: "UTC",',
  ],
  "recurrence-detach-route": [
    "task-writes",
    "return command.recurrence === undefined",
    "return command.recurrence == null",
  ],
  "enrichment-masks-receipt": [
    "task-scope",
    "status = httpFailureStatus(error) ?? status;",
    "throw error;",
  ],
  "enrichment-attempt-limit": [
    "task-scope",
    "attempt < 2 && !signal.aborted",
    "attempt < 3 && !signal.aborted",
  ],
  "enrichment-shared-deadline": [
    "task-scope",
    "...host.trace.request(signal),",
    "...host.trace.request(AbortSignal.timeout(1_000)),",
  ],
  "enrichment-pooled-connection": [
    "task-scope",
    "        freshConnection: true,\n",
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

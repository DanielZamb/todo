import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { runGroup } from "../../../harness/src/process-group.ts";
import type { syncCases } from "../test/sync-cases.ts";

const core = "packages/client-core/src";
const contract = "packages/contract/src";
const reducer = `${core}/profile-store.ts`;
const sync = `${core}/profile-sync.ts`;
const client = `${core}/client.ts`;
const transport = `${core}/patch-feed.ts`;

type Rule = readonly [
  name: string,
  test: keyof typeof syncCases,
  path: string,
  before: string | RegExp,
  after: string,
];

const rules: readonly Rule[] = [
  [
    "predecessor",
    "replay",
    reducer,
    "if (patch.predecessor !== snapshot.cursor) return null;",
    "",
  ],
  [
    "tasks",
    "replay",
    reducer,
    /const tasks = update\([\s\S]*?\);/u,
    "const tasks = snapshot.tasks;",
  ],
  [
    "edges",
    "replay",
    reducer,
    /const dependencies = update\([\s\S]*?\);/u,
    "const dependencies = snapshot.dependencies;",
  ],
  [
    "graph",
    "replay",
    reducer,
    /const graph = update\([\s\S]*?\);/u,
    "const graph = snapshot.graph;",
  ],
  [
    "catalog",
    "replay",
    reducer,
    "patch.catalog ?? snapshot.catalog",
    "snapshot.catalog",
  ],
  [
    "through",
    "advanceAndRollover",
    reducer,
    "through: patch.through",
    "through: snapshot.through",
  ],
  [
    "empty-view",
    "advanceAndRollover",
    reducer,
    "changesView ? patch.view_clock : snapshot.view_clock",
    "patch.view_clock",
  ],
  [
    "rollover",
    "advanceAndRollover",
    reducer,
    "graph !== snapshot.graph ||\n    patch.catalog !== undefined",
    "graph !== snapshot.graph;\n  if (!changesView && patch.catalog !== undefined) return { ...snapshot, cursor: patch.cursor, through: patch.through }",
  ],
  [
    "write-epoch",
    "writeOnSubscribedScope",
    sync,
    "store.getSnapshot() === null ? null : scope",
    "store.getSnapshot() === null ? null : openScope(scope.profile)",
  ],
  [
    "authorization-scope",
    "rejectForeign",
    transport,
    "envelope.profile_id !== profile",
    "false",
  ],
  [
    "visible-task",
    "rejectTombstone",
    `${contract}/sync/view.ts`,
    "task.deleted_at === null",
    "true",
  ],
  [
    "reset-view",
    "purgeAndRestore",
    sync,
    "              store.publish(null);",
    "",
  ],
  [
    "reset-probe-generation",
    "purgeAndRestore",
    sync,
    'case "reset": {',
    'case "reset": {\n              if (store.getSnapshot()?.through.generation !== "initial") continue connections;',
  ],
  [
    "replay-expired",
    "restartCoverage",
    sync,
    'case "reset": {',
    'case "reset": {\n              if (envelope.reason === "replay_expired") continue connections;',
  ],
  [
    "cursor-invalid",
    "invalidCursor",
    sync,
    'case "reset": {',
    'case "reset": {\n              if (envelope.reason === "cursor_invalid") continue connections;',
  ],
  [
    "eof-credential",
    "eofAndNetwork",
    sync,
    "        if (probing)\n          throw invalidResponse",
    "        options.onCredentialRejected?.();\n        if (probing)\n          throw invalidResponse",
  ],
  [
    "network-retry",
    "eofAndNetwork",
    sync,
    / {8}if \(\n {10}!\(error instanceof ClientFailure\) \|\|\n {10}error.code !== "server_required"\n {8}\)\n {10}throw error;/u,
    "        throw error;",
  ],
  [
    "reauth-drop",
    "revokeOnReconnect",
    sync,
    "stop(options.onCredentialRejected);",
    "stop();",
  ],
  [
    "reauth-clear-view",
    "revokeOnReconnect",
    sync,
    "stop(options.onCredentialRejected);",
    "options.onCredentialRejected?.();",
  ],
  ["initial-auth", "uncertainAuth", sync, "          isReconnect &&\n", ""],
  [
    "definite-auth",
    "uncertainAuth",
    transport,
    "  let body: unknown;",
    "  if (status === 401) throw authRequired();\n  let body: unknown;",
  ],
  [
    "terminal-event",
    "incompatible",
    sync,
    'error.code !== "server_required"',
    'error.code !== "server_required" && error.code !== "incompatible_contract"',
  ],
  [
    "deleted-profile",
    "deletedProfile",
    sync,
    "scope = openScope(next);",
    "scope = openScope(previousProfile);",
  ],
  [
    "one-probe",
    "singleDeletionProbe",
    sync,
    / {8}if \(probing\)\n {10}throw invalidResponse\([\s\S]*?\);/u,
    "",
  ],
  [
    "reject-deleted-choice",
    "singleDeletionProbe",
    sync,
    "next === null || next === previousProfile",
    "next === null",
  ],
  [
    "stale-stop",
    "cancelLateSelection",
    client,
    "if (active !== epoch) return;",
    "",
  ],
  [
    "stale-callback",
    "cancelLateSelection",
    sync,
    /const next = await untilAbort\([\s\S]*?if \(signal.aborted\) return;/u,
    "const next = await options.selectProfile({ previousProfile, signal });",
  ],
  [
    "reset-epoch",
    "fenceLateRead",
    client,
    "        openScope(profile) {\n          closeScope();",
    "        openScope(profile) {",
  ],
  [
    "background-patch-span",
    "advanceAndRollover",
    sync,
    '"sync_patch",',
    '"projection",',
  ],
  [
    "patch-inherits-opener",
    "traceOpeningOnly",
    sync,
    'undefined,\n                "sync_patch"',
    'options.trace,\n                "sync_patch"',
  ],
  [
    "decode-inherits-opener",
    "traceOpeningOnly",
    transport,
    "first ? options.trace : undefined",
    "options.trace",
  ],
];

const [name, binary] = process.argv.slice(2);
if (name === "list") {
  for (const [rule, test] of rules) console.log(`${rule} ${test}`);
} else {
  const rule = rules.find(([id]) => id === name);
  assert.ok(rule && binary && isAbsolute(binary));
  const [, test, path, before, after] = rule;
  const source = readFileSync(path, "utf8");
  const changed = source.replace(before, after);
  assert.notEqual(changed, source, `Rule anchor missing: ${name}`);
  try {
    writeFileSync(path, changed);
    const bun = Bun.which("bun");
    assert.ok(bun);
    const result = await runGroup(
      [
        bun,
        "scripts/compile.ts",
        join("packages", "client-core", "consumers", "sync-proof.ts"),
        binary,
      ],
      {
        cwd: process.cwd(),
        env: {
          HOME: process.env.HOME ?? "",
          USERPROFILE: process.env.USERPROFILE ?? process.env.HOME ?? "",
          TMPDIR: process.env.TMPDIR ?? "",
          PATH: process.env.PATH ?? "/usr/bin:/bin",
        },
        timeoutMs: 20_000,
        evidence: (pgid, live, zombies) =>
          console.log(JSON.stringify({ pgid, live, zombies })),
      },
    );
    console.log(
      JSON.stringify({
        name,
        test,
        compile: result.exitCode,
        stdout: result.stdout.trim(),
        stderr: result.stderr.trim(),
      }),
    );
    assert.equal(result.exitCode, 0);
  } finally {
    writeFileSync(path, source);
  }
}

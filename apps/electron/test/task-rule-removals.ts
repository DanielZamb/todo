const session = "apps/electron/src/session/session.ts";
const commands = "apps/electron/src/tasks/commands.ts";
const watch = "harness/scripts/electron/keychain-attribution.ts";

export const taskRuleRemovals = [
  {
    name: "captured-version",
    source: commands,
    marker: /from_version: version, changes/u,
    substitute: "from_version: version + 1, changes",
    witness: "response-first",
  },
  {
    name: "changed-fields-only",
    source: commands,
    marker: /const changes = \{/u,
    substitute: "const changes = { description: draft.description,",
    witness: "response-first",
  },
  {
    name: "visible-pending",
    source: session,
    marker: /pending: sync.getPendingIntents\(\),/u,
    substitute: "pending: [],",
    witness: "patch-first",
  },
  {
    name: "current-profile-only",
    source: session,
    marker: /view.snapshot.profile_id !== profile \|\|/u,
    substitute: "",
    witness: "task-scope",
  },
  {
    name: "current-task-only",
    source: session,
    marker:
      /\(args\[1\]\?\.task && !view.snapshot.tasks.has\(args\[1\].task\)\)/u,
    substitute: "false",
    witness: "task-scope",
  },
  {
    name: "lost-reply-history",
    source: session,
    marker: /const task = selected \?\? view.recovery\?\.recovery.task;/u,
    substitute: "const task = selected;",
    witness: "lost",
  },
  {
    name: "failed-session-retained",
    source: session,
    marker: /publish\(\s+\{ ...profileView, signOutError:/u,
    substitute:
      "await clearLocal(); return; publish({ ...profileView, signOutError:",
    witness: "retry-sign-out",
  },
  {
    name: "stale-sign-out-fence",
    source: session,
    marker: /if \(!stillCurrent\(\)\) return;/u,
    substitute: "",
    witness: "late-sign-out",
  },
  {
    name: "stop-dispatches-during-sign-out",
    source: session,
    marker: /const retainedRecovery = recovery;\s+stopProfile\(\);/u,
    substitute: "const retainedRecovery = recovery;",
    witness: "late-sign-out",
  },
  {
    name: "exclude-attributed-os-signatures",
    source: watch,
    marker: /if \(exclusion\) excluded.push\(exclusion\);/u,
    substitute: "",
    witness: "keychain-attribution",
  },
  {
    name: "keychain-exact-signature",
    source: watch,
    marker: /category === "cas";/u,
    substitute: "true;",
    witness: "keychain-attribution",
  },
  {
    name: "keychain-owned-group",
    source: watch,
    marker: /owned.has\(current.pid\) \|\|\s+owned.has\(current.pgid\) \|\|/u,
    substitute: "",
    witness: "keychain-attribution",
  },
  {
    name: "keychain-ancestry",
    source: watch,
    marker: /if \(current.pid === 1\) return \{ line, ...source \};/u,
    substitute: "if (true) return { line, ...source };",
    witness: "keychain-attribution",
  },
];

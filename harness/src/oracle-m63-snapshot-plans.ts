import type { M63CliPlan } from "./oracle-m63-cli-plans.ts";
import { type M63Plan, plan } from "./oracle-m63-plan.ts";

/**
 * Every step of cli-rm-force-snapshots, in plan order: the Task and its Snapshots
 * are made over HTTP, `rm --force` runs on the CLI of each build, and the two
 * Snapshot step kinds (snapshot-steps.ts) look at the session's own Snapshot
 * folder. The Purge of M6-3 in a session that holds Snapshots.
 */
const history = ["profiles", "m63-a", "tasks", null, "history"] as const;
const one = ["profiles", "m63-a", "tasks", null] as const;

export const m63SnapshotHttpPlans: readonly M63Plan[] = [
  plan(
    "snap-create-task",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan("snap-create-existing", "request", "POST", ["snapshots"], "owner"),
  plan("snap-delete", "request", "DELETE", one, "owner"),
  plan("snap-history-before", "request", "GET", history, "reader"),
  plan("snap-history-previews", "request", "GET", history, "reader"),
  plan("snap-files-existing", "snapshot-files"),
  plan("snap-create-newer", "request", "POST", ["snapshots"], "owner"),
  plan("snap-files-newer", "snapshot-files"),
  plan(
    "snap-corrupt-older",
    "snapshot-manifest",
    undefined,
    undefined,
    undefined,
    "corrupt",
  ),
  plan("snap-files-fault", "snapshot-files"),
  plan("snap-history-fault", "request", "GET", history, "reader"),
  plan(
    "snap-restore-older",
    "snapshot-manifest",
    undefined,
    undefined,
    undefined,
    "restore",
  ),
  plan("snap-files-purged", "snapshot-files"),
  plan("snap-history-purged", "request", "GET", history, "reader"),
  plan("snap-show-purged", "request", "GET", one, "reader"),
];

const force = (
  id: string,
  head: readonly string[],
  credential: string,
  version: string,
  snapshot?: true,
): M63CliPlan => ({
  id,
  output: "json",
  ...(snapshot && { snapshot }),
  argv: [
    "rm",
    null,
    "--force",
    ...head,
    "--profile",
    "m63-a",
    "--credential-profile",
    credential,
    "--expected-version",
    version,
    "--format",
    "json",
  ],
});

export const m63SnapshotCliPlans: readonly M63CliPlan[] = [
  force("snap-preview-owner", ["--dry-run"], "m63-owner", "2"),
  force("snap-preview-writer", ["--dry-run"], "m63-writer", "2"),
  force("snap-preview-unscoped", ["--dry-run"], "m63-unscoped", "2"),
  force("snap-force-fault", [], "m63-writer", "2", true),
  force("snap-force-apply", [], "m63-writer", "2"),
  force("snap-force-again", [], "m63-owner", "2"),
];

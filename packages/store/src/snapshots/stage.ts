import { randomUUID } from "node:crypto";
import { chmodSync, constants, copyFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { TaskId } from "@todo/domain";
import { redactHistory } from "../append/redact-history.ts";
import type { ManagedAttachments } from "../attachments/managed-files.ts";
import { hexKey, queueTaskCleanup } from "../attachments/purge-cleanup.ts";
import { maintainCopy } from "../sqlite/maintain-copy.ts";
import type { CleanupRow } from "./live-facts.ts";

export const stagePath = (directory: string) =>
  join(directory, `.restore-${randomUUID()}.sqlite`);

export function removeStage(path: string) {
  for (const suffix of ["", "-wal", "-shm", "-journal"])
    rmSync(path + suffix, { force: true });
}

/**
 * Copies a Snapshot to a private stage and brings it to what a Restore
 * installs: the current schema, with every Purged id redacted and recorded,
 * and the cleanup queue holding only erasures for those ids, carried from the
 * live database as well as the stage.
 */
export function prepareStage(input: {
  readonly source: string;
  readonly stage: string;
  readonly purged: readonly TaskId[];
  readonly cleanup: readonly CleanupRow[];
  readonly files: ManagedAttachments;
}) {
  copyFileSync(input.source, input.stage, constants.COPYFILE_EXCL);
  chmodSync(input.stage, 0o600);
  const purged = new Set(input.purged.map(hexKey));
  return maintainCopy(input.stage, (lease) => {
    let changed = false;
    for (const id of input.purged) {
      if (
        redactHistory(lease, id, (task) =>
          queueTaskCleanup(lease, input.files, task),
        )
      )
        changed = true;
      if (
        lease.run(
          "INSERT INTO purged_tasks (id) VALUES (?) ON CONFLICT DO NOTHING",
          id,
        ).changes !== 0
      )
        changed = true;
    }
    const queued = lease.all(
      "SELECT profile_key, task_key FROM attachment_cleanup",
    ) as readonly CleanupRow[];
    for (const row of queued)
      if (!purged.has(row.task_key)) {
        lease.run(
          "DELETE FROM attachment_cleanup WHERE profile_key = ? AND task_key = ?",
          row.profile_key,
          row.task_key,
        );
        changed = true;
      }
    for (const row of input.cleanup)
      if (
        purged.has(row.task_key) &&
        lease.run(
          "INSERT INTO attachment_cleanup (profile_key, task_key) VALUES (?, ?) ON CONFLICT DO NOTHING",
          row.profile_key,
          row.task_key,
        ).changes !== 0
      )
        changed = true;
    return changed;
  });
}

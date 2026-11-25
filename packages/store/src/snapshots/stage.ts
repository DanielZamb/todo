import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  openSync,
  readSync,
  rmSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import type { TaskId } from "@todo/domain";
import {
  insertPurgedTasks,
  redactHistoryMany,
} from "../append/redact-history.ts";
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

function copyPrivateFile(source: string, destination: string) {
  const inFd = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  let outFd: number | undefined;
  let completed = false;
  try {
    outFd = openSync(
      destination,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      0o600,
    );
    const buffer = Buffer.allocUnsafe(64 * 1024);
    for (
      let read = readSync(inFd, buffer, 0, buffer.length, null);
      read > 0;
      read = readSync(inFd, buffer, 0, buffer.length, null)
    ) {
      let written = 0;
      while (written < read) {
        written += writeSync(outFd, buffer, written, read - written);
      }
    }
    completed = true;
  } finally {
    try {
      if (outFd !== undefined) closeSync(outFd);
    } finally {
      closeSync(inFd);
      if (!completed && outFd !== undefined) removeStage(destination);
    }
  }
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
  copyPrivateFile(input.source, input.stage);
  const purged = new Set(input.purged.map(hexKey));
  return maintainCopy(input.stage, (lease) => {
    let changed = redactHistoryMany(lease, input.purged, (task) =>
      queueTaskCleanup(lease, input.files, task),
    );
    if (insertPurgedTasks(lease, input.purged) !== 0) changed = true;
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

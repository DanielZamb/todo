import { existsSync } from "node:fs";
import type { TaskId } from "@todo/domain";
import { redactHistory } from "../append/redact-history.ts";
import { queueTaskCleanup } from "../attachments/purge-cleanup.ts";
import { readPurgedTaskIds } from "../projection/purged-tasks.ts";
import { redactOwnerSnapshots } from "../sqlite/owner-snapshot-redaction.ts";
import {
  attachmentFilesOf,
  completePurgeCleanup,
  openedByMigration,
  type Store,
  withPurgeWriter,
} from "../sqlite/store.ts";
import { snapshotDirectory } from "./files.ts";
import { readJournal } from "./journal.ts";

/**
 * Applies the Purged ids that outlive the database to what was just opened.
 * An older copy swapped in beside the journal comes back with History the
 * Purge had erased; the journal names those ids, and their History is
 * redacted before anything is served. After a migration, every stored
 * Snapshot is redacted with the union of both lists as well.
 */
export function reconcilePurgedIds(store: Store) {
  const directory = snapshotDirectory(store.databasePath);
  const journal = existsSync(directory) ? readJournal(directory) : [];
  // Nothing to apply and nothing migrated: opening a Store does no extra read.
  if (journal.length === 0 && !openedByMigration(store)) return;
  const recorded = new Set<TaskId>(store.readCut(readPurgedTaskIds).value);
  const missing = journal.filter((id) => !recorded.has(id));
  if (missing.length > 0) {
    const files = attachmentFilesOf(store);
    withPurgeWriter(store, ({ writer, redact }) => {
      for (const id of missing) {
        redact(() =>
          redactHistory(writer, id, (task) =>
            queueTaskCleanup(writer, files, task),
          ),
        );
        writer.run(
          "INSERT INTO purged_tasks (id) VALUES (?) ON CONFLICT DO NOTHING",
          id,
        );
      }
    });
    completePurgeCleanup(store);
  }
  if (!openedByMigration(store)) return;
  const union = [...new Set([...journal, ...recorded, ...missing])];
  if (union.length === 0) return;
  redactOwnerSnapshots(store.databasePath, (copy) => {
    let changed = false;
    for (const id of union) if (redactHistory(copy, id)) changed = true;
    return changed;
  });
}

import { randomUUID } from "node:crypto";
import { lstatSync } from "node:fs";
import {
  insertPurgedTasks,
  redactHistoryMany,
} from "../append/redact-history.ts";
import { queueTaskCleanup } from "../attachments/purge-cleanup.ts";
import { redactOwnerSnapshots } from "../sqlite/owner-snapshot-redaction.ts";
import {
  attachmentFilesOf,
  completePurgeCleanup,
  openedByMigration,
  purgedIdsAtOpen,
  type Store,
  withPurgeWriter,
} from "../sqlite/store.ts";
import { snapshotDirectory } from "./files.ts";
import { catchUpJournal, inspectJournal } from "./journal.ts";

/**
 * Applies the Purged ids that outlive the database to what was just opened,
 * and the other way round. An older copy swapped in beside the journal comes
 * back with History the Purge had erased; the journal names those ids, and
 * their History is redacted before anything is served. A Purge that
 * committed but could not write the journal (a crash, a full disk) leaves
 * ids that the journal lacks, or a damaged file; the journal is rewritten
 * with the union. After a migration, every stored Snapshot is redacted with
 * the union of both lists as well.
 */
export function reconcilePurgedIds(store: Store) {
  const directory = snapshotDirectory(store.databasePath);
  const dirEntry = lstatSync(directory, { throwIfNoEntry: false });
  const journal = dirEntry?.isDirectory()
    ? inspectJournal(directory)
    : ({ kind: "ids", ids: [] } as const);
  const listed = journal.kind === "ids" ? journal.ids : [];
  // The ids came with the cut that opened the Store: no extra read.
  const recorded = purgedIdsAtOpen(store);
  // Nothing to apply and nothing migrated: opening a Store does no extra work.
  if (
    listed.length === 0 &&
    recorded.length === 0 &&
    journal.kind === "ids" &&
    !openedByMigration(store)
  )
    return;
  const known = new Set(recorded);
  const missing = listed.filter((id) => !known.has(id));
  if (missing.length > 0) {
    const files = attachmentFilesOf(store);
    withPurgeWriter(store, ({ writer, redact }) => {
      const redacted = redact(() =>
        redactHistoryMany(writer, missing, (task) =>
          queueTaskCleanup(writer, files, task),
        ),
      );
      const inserted = insertPurgedTasks(writer, missing);
      if (redacted || inserted !== 0) {
        writer.run(
          "UPDATE store_state SET generation = generation + 1, public_generation = ? WHERE singleton = 1",
          randomUUID(),
        );
      }
    });
    completePurgeCleanup(store);
  }
  // The live database is right now; the journal catches up last, before serving.
  const union = [...new Set([...listed, ...recorded])];
  catchUpJournal(store.databasePath, union);
  if (!openedByMigration(store)) return;
  if (union.length === 0) return;
  redactOwnerSnapshots(store.databasePath, (copy) =>
    redactHistoryMany(copy, union),
  );
}

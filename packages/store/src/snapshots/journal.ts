import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TaskId } from "@todo/domain";
import { Schema } from "effect";
import { privateFile } from "../sqlite/paths.ts";
import {
  ensureSnapshotDirectory,
  snapshotDirectory,
  writeJson,
} from "./files.ts";

const decodeIds = Schema.decodeUnknownSync(Schema.Array(TaskId));

export const journalPath = (directory: string) =>
  join(directory, "purged.json");

/**
 * What the journal file holds. A file that is zero-length, torn or not a list
 * of Task ids is `damaged`: it is never read as an empty list, because that
 * would forget the ids it was written to remember.
 */
export type Journal =
  | { readonly kind: "ids"; readonly ids: readonly TaskId[] }
  | { readonly kind: "damaged" };

export function inspectJournal(directory: string): Journal {
  const path = journalPath(directory);
  if (privateFile(path) === undefined) return { kind: "ids", ids: [] };
  const text = readFileSync(path, "utf8");
  try {
    return { kind: "ids", ids: decodeIds(JSON.parse(text)) };
  } catch {
    return { kind: "damaged" };
  }
}

/**
 * The ids of every Task Purged here, beside the replaceable database and
 * holding no content. A Restore keeps it, so an old copy of a Task cannot
 * come back with its text. A damaged file is refused, not read as `[]`: the
 * next open rewrites it from the Purged Tasks.
 */
export function readJournal(directory: string) {
  const journal = inspectJournal(directory);
  if (journal.kind === "damaged")
    throw new Error(
      "The Purged-id journal is damaged; the next open rewrites it",
    );
  return journal.ids;
}

export function writeJournal(directory: string, ids: readonly TaskId[]) {
  writeJson(journalPath(directory), [...ids].sort());
}

/**
 * The one owner of "the journal holds every Purged id of the database": it
 * writes the union of the journal and `recorded`, durably, when the journal
 * lacks an id or is damaged, and does nothing otherwise. A Purge calls it
 * after its commit and a Store calls it at open and before a write when a
 * Purge's own call could not. Returns whether it wrote.
 */
export function catchUpJournal(
  databasePath: string,
  recorded: readonly string[],
) {
  const journal = inspectJournal(snapshotDirectory(databasePath));
  const have = new Set(journal.kind === "ids" ? journal.ids : []);
  const union = new Set<TaskId>([...have, ...decodeIds(recorded)]);
  if (journal.kind === "ids" && union.size === have.size) return false;
  writeJournal(ensureSnapshotDirectory(databasePath), [...union]);
  return true;
}

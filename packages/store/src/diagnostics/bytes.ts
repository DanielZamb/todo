import { lstatSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { attachmentFilesOf, type Store } from "../sqlite/store.ts";

// A size read must not fail a Diagnostics poll: a file that is gone is 0 bytes.
const fileBytes = (path: string) =>
  statSync(path, { throwIfNoEntry: false })?.size ?? 0;

/**
 * The bytes under a path: a file's own size, a folder's contents added up, a
 * missing path 0. A symbolic link is not followed (counted as 0), and a folder
 * that goes away while it is read counts what was read. Candidate 15
 * `directoryBytes`.
 */
export function treeBytes(path: string): number {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry || entry.isSymbolicLink()) return 0;
  if (entry.isFile()) return entry.size;
  if (!entry.isDirectory()) return 0;
  try {
    return readdirSync(path).reduce(
      (total, name) => total + treeBytes(join(path, name)),
      0,
    );
  } catch {
    return 0;
  }
}

/** The sizes of the database, its write-ahead log and the Attachment folder. */
export function storageBytesOf(places: {
  readonly databasePath: string;
  readonly attachmentRoot: string;
}) {
  return {
    database_bytes: fileBytes(places.databasePath),
    wal_bytes: fileBytes(`${places.databasePath}-wal`),
    attachment_store_bytes: treeBytes(places.attachmentRoot),
  };
}

export function readStorageBytes(store: Store) {
  return storageBytesOf({
    databasePath: store.databasePath,
    attachmentRoot: attachmentFilesOf(store).root,
  });
}

import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { newestFirst, SnapshotManifest } from "@todo/domain";
import { Schema } from "effect";
import { manifestName, snapshotDirectory } from "../snapshots/files.ts";

/** One Owner Snapshot, as far as Diagnostics shows it. */
export interface SnapshotFacts {
  readonly id: string;
  readonly created_at: SnapshotManifest["created_at"];
  readonly seq: number;
  readonly size: number;
  readonly schema_version: number;
}

const decode = Schema.decodeUnknownSync(SnapshotManifest);

/**
 * The Snapshots beside the database, newest first, read from their manifests
 * and nothing else. Unlike listing Snapshots it changes no file: a poll once a
 * second must not sweep staged files, nor adopt a database copy that has no
 * manifest. A manifest that cannot be read, or whose name is not its id, is
 * left out, so one bad file cannot fail the read; a missing folder is no
 * Snapshots.
 */
export function readSnapshotFacts(databasePath: string): SnapshotFacts[] {
  const directory = snapshotDirectory(databasePath);
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch {
    return [];
  }
  const manifests: SnapshotManifest[] = [];
  for (const name of names) {
    if (!manifestName.test(name)) continue;
    try {
      const file = join(directory, name);
      if (!lstatSync(file).isFile()) continue;
      const value = decode(JSON.parse(readFileSync(file, "utf8")));
      if (name === `${value.id}.json`) manifests.push(value);
    } catch {
      // A manifest that is unreadable is not a Snapshot Diagnostics can show.
    }
  }
  return manifests
    .sort(newestFirst)
    .map(({ id, created_at, seq, size, schema_version }) => ({
      id,
      created_at,
      seq,
      size,
      schema_version,
    }));
}

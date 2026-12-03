import { lstatSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { defaultRetention, planPrune, SnapshotRetention } from "@todo/domain";
import { Schema } from "effect";
import {
  existingSnapshotDirectory,
  loadManifests,
  snapshotDirectory,
} from "./files.ts";

const decodeRetention = Schema.decodeUnknownSync(SnapshotRetention);

/**
 * The policy is the optional retention.json beside the manifests, else the
 * defaults. A file that does not decode is a storage fault, not a default.
 */
function retentionPolicy(directory: string) {
  const path = join(directory, "retention.json");
  const entry = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!entry) return defaultRetention;
  const isPosix = process.platform !== "win32";
  if (
    !entry.isFile() ||
    entry.isSymbolicLink() ||
    entry.nlink !== 1n ||
    (isPosix &&
      (entry.uid !== BigInt(process.getuid?.() ?? -1) ||
        (entry.mode & 0o022n) !== 0n))
  )
    throw new Error(`Expected a regular retention policy file: ${path}`);
  return decodeRetention(JSON.parse(readFileSync(path, "utf8")));
}

/** Removes the Snapshots the policy no longer keeps; the newest always stays. */
export function pruneSnapshots(
  databasePath: string,
  dryRun: boolean,
  now: number,
) {
  const directory = snapshotDirectory(databasePath);
  const hasDirectory = existingSnapshotDirectory(directory);
  const manifests = hasDirectory
    ? loadManifests(directory).map(({ value }) => value)
    : [];
  const removed = planPrune(
    manifests,
    hasDirectory ? retentionPolicy(directory) : defaultRetention,
    now,
  );
  if (!dryRun)
    for (const value of removed) {
      unlinkSync(value.path);
      unlinkSync(join(directory, `${value.id}.json`));
    }
  return {
    dry_run: dryRun,
    removed,
    retained: manifests.length - removed.length,
  };
}

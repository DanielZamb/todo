import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { defaultRetention, planPrune, SnapshotRetention } from "@todo/domain";
import { Schema } from "effect";
import { loadManifests, snapshotDirectory } from "./files.ts";

const decodeRetention = Schema.decodeUnknownSync(SnapshotRetention);

/**
 * The policy is the optional retention.json beside the manifests, else the
 * defaults. A file that does not decode is a storage fault, not a default.
 */
function retentionPolicy(directory: string) {
  const path = join(directory, "retention.json");
  return existsSync(path)
    ? decodeRetention(JSON.parse(readFileSync(path, "utf8")))
    : defaultRetention;
}

/** Removes the Snapshots the policy no longer keeps; the newest always stays. */
export function pruneSnapshots(
  databasePath: string,
  dryRun: boolean,
  now: number,
) {
  const directory = snapshotDirectory(databasePath);
  const manifests = existsSync(directory)
    ? loadManifests(directory).map(({ value }) => value)
    : [];
  const removed = planPrune(
    manifests,
    existsSync(directory) ? retentionPolicy(directory) : defaultRetention,
    now,
  );
  if (!dryRun)
    for (const value of removed) {
      unlinkSync(join(directory, `${value.id}.json`));
      unlinkSync(value.path);
    }
  return {
    dry_run: dryRun,
    removed,
    retained: manifests.length - removed.length,
  };
}

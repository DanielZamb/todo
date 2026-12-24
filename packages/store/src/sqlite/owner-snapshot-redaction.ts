import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import { syncFile } from "@todo/private-files";
import { loadManifests, replaceManifest } from "../snapshots/files.ts";
import { PurgeStoppedBySnapshot } from "../snapshots/refusal.ts";
import { maintainCopy } from "./maintain-copy.ts";
import { checksum, copiedFacts } from "./owner-snapshot.ts";
import { privateFile, privatePath } from "./paths.ts";
import type { WriteLease } from "./transactions.ts";

export function redactOwnerSnapshots(
  database: string,
  redact: (writer: WriteLease) => boolean,
) {
  const directory = join(dirname(database), "snapshots");
  privatePath(join(directory, "probe"));
  for (const { manifest, value } of loadManifests(directory)) {
    const { path } = value;
    const file = privateFile(path);
    if (
      !file ||
      Number(file.size) !== value.size ||
      checksum(path) !== value.sha256
    )
      throw new PurgeStoppedBySnapshot(value.id);
    if (
      ["-wal", "-shm", "-journal"].some((suffix) =>
        lstatSync(path + suffix, { throwIfNoEntry: false }),
      )
    )
      throw new Error("Snapshot has unexpected SQLite sidecars");
    const { changed, migrated } = maintainCopy(path, redact);
    if (!changed && !migrated) continue;
    const facts = copiedFacts(path);
    if (facts.seq !== value.seq)
      throw new Error("Snapshot History cut changed during redaction");
    syncFile(path);
    replaceManifest(manifest, {
      ...value,
      ...facts,
      size: Number(privateFile(path)?.size),
      sha256: checksum(path),
    });
  }
}

import { randomUUID } from "node:crypto";
import {
  closeSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  Instant,
  newestFirst,
  SnapshotId,
  SnapshotManifest,
} from "@todo/domain";
import {
  makePrivateDirectory,
  replaceFile,
  syncFile,
} from "@todo/private-files";
import { Schema } from "effect";
import { checksum, copiedFacts } from "../sqlite/owner-snapshot.ts";
import { privateFile, privatePath } from "../sqlite/paths.ts";
import { SnapshotRefusal, snapshotDirectoryMessage } from "./refusal.ts";
import { removeStray, sweepStrays } from "./stray.ts";

export const manifestName =
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.json$/u;
const databaseName = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.sqlite$/u;
const stageName =
  /^(?:[a-f0-9-]{36}\.sqlite\.tmp|\.restore-[a-f0-9-]{36}\.sqlite)(?:-(?:wal|shm|journal))?$/u;
// The shape of a randomUUID(), as in manifestName and databaseName.
const uuidShape = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
/**
 * The staged JSON files that a process killed before the rename leaves in the
 * snapshots folder: one entry per kind, each the name of what its writer
 * stages. Adding or dropping a kind is a one-line change here.
 */
const jsonTemporaryKinds = [
  // writeJson, for the Purged-id journal (writeJournal)
  `purged\\.json\\.${uuidShape}`,
  // writeJson, for a manifest (replaceManifest)
  `${uuidShape}\\.json\\.${uuidShape}`,
  // publishOwnerSnapshot's staged manifest, `<manifest>.tmp`
  `${uuidShape}\\.json`,
];
const jsonTemporaryName = new RegExp(
  `^(?:${jsonTemporaryKinds.join("|")})\\.tmp$`,
  "u",
);
const decodeManifest = Schema.decodeUnknownSync(SnapshotManifest);
const decodeId = Schema.is(SnapshotId);
const decodeInstant = Schema.decodeUnknownSync(Instant);

export const snapshotDirectory = (databasePath: string) =>
  join(dirname(databasePath), "snapshots");

/** The private directory beside the database, created when it is missing. */
export function ensureSnapshotDirectory(databasePath: string) {
  const directory = snapshotDirectory(databasePath);
  try {
    makePrivateDirectory(directory);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST"))
      throw error;
  }
  if (!lstatSync(directory).isDirectory())
    throw new SnapshotRefusal("invalid_snapshot", snapshotDirectoryMessage);
  privatePath(join(directory, "probe"));
  return directory;
}

/**
 * Checks whether an existing snapshots directory is a real private 0700
 * directory without creating it or following symlinks.
 */
export function existingSnapshotDirectory(directory: string): boolean {
  const entry = lstatSync(directory, { throwIfNoEntry: false });
  if (!entry) return false;
  if (!entry.isDirectory())
    throw new SnapshotRefusal("invalid_snapshot", snapshotDirectoryMessage);
  privatePath(join(directory, "probe"));
  return true;
}

/** Rejects stray WAL, SHM, or rollback journal sidecars beside a Snapshot DB. */
export function assertNoSnapshotSidecars(path: string) {
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    if (lstatSync(path + suffix, { throwIfNoEntry: false }))
      throw new SnapshotRefusal(
        "invalid_snapshot",
        "Snapshot has unexpected SQLite sidecars",
      );
  }
}

export function writeJson(path: string, value: unknown) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  const fd = openSync(temporary, "wx", 0o600);
  let published = false;
  try {
    try {
      writeFileSync(fd, JSON.stringify(value, null, 2));
    } finally {
      closeSync(fd);
    }
    syncFile(temporary);
    replaceFile(temporary, path);
    published = true;
    syncFile(dirname(path));
  } finally {
    if (!published) unlinkSync(temporary);
  }
}

export const replaceManifest = (path: string, value: SnapshotManifest) =>
  writeJson(path, value);

/**
 * Removes the staged JSON files that a killed process left in `directory`
 * (`jsonTemporaryKinds`), and nothing else: no other `.tmp` name, nothing in a
 * subfolder, nothing outside the folder, nothing that is not a regular file. A
 * folder that is a symlink is not followed, and one that is missing is not
 * created. A stray that cannot be removed is recorded and kept (`stray.ts`),
 * and the sweep goes on. Returns the removed names, sorted.
 *
 * It must run after the database claim and before the Store serves, as
 * `openStore` does: only the owner of the claim stages these files, so one
 * found then belongs to a dead process. Run without the claim, it could delete
 * the temporary of a live `writeJson` in another process.
 */
export function sweepJsonTemporaries(directory: string) {
  return sweepStrays(directory, jsonTemporaryName, { regularFilesOnly: true });
}

/**
 * Removes the staged Snapshot copies that a killed process left in `directory`
 * (`stageName`: `<uuid>.sqlite.tmp` and `.restore-<uuid>.sqlite`, each with its
 * `-wal`, `-shm` and `-journal` files), and nothing else. Same folder rules,
 * same record of a stray it cannot remove, and the same place in the open as
 * `sweepJsonTemporaries`, for the same reason: after the claim, one found is a
 * dead process's. Returns the removed names, sorted.
 */
export function sweepStagedCopies(directory: string) {
  return sweepStrays(directory, stageName);
}

/**
 * Every manifest in the directory, newest first. Staging leftovers are
 * removed, and a database copy with no manifest, such as an interrupted
 * Snapshot, is adopted under the reason "interrupted Snapshot".
 */
export function loadManifests(directory: string) {
  const names = readdirSync(directory);
  const manifests = names
    .filter((name) => manifestName.test(name))
    .map((name) => {
      const manifest = join(directory, name);
      // The Snapshot a refusal names is the one the file name carries.
      const named = name.slice(0, -".json".length);
      if (!lstatSync(manifest).isFile())
        throw new SnapshotRefusal(
          "invalid_snapshot",
          "Snapshot must be a regular file",
          named,
        );
      if (!privateFile(manifest))
        throw new Error("Snapshot manifest disappeared");
      const value = decodeManifest(JSON.parse(readFileSync(manifest, "utf8")));
      if (name !== `${value.id}.json`)
        throw new SnapshotRefusal(
          "invalid_snapshot",
          "Snapshot manifest ID does not match",
          named,
        );
      return {
        manifest,
        value: {
          ...value,
          path: privatePath(join(directory, `${value.id}.sqlite`)),
        },
      };
    });
  const published = new Set(manifests.map(({ value }) => value.id));
  for (const name of names) {
    const path = join(directory, name);
    if (stageName.test(name)) removeStray(directory, name);
    if (!databaseName.test(name)) continue;
    const id = name.slice(0, -7);
    if (published.has(id)) continue;
    const file = privateFile(path);
    if (!file) throw new Error("Interrupted Snapshot disappeared");
    const value = decodeManifest({
      id,
      path,
      created_at: decodeInstant(new Date(Number(file.mtimeMs)).toISOString()),
      reason: "interrupted Snapshot",
      ...copiedFacts(path),
      size: Number(file.size),
      sha256: checksum(path),
    });
    const manifest = join(directory, `${id}.json`);
    replaceManifest(manifest, value);
    manifests.push({ manifest, value });
  }
  return manifests.sort(({ value: a }, { value: b }) => newestFirst(a, b));
}

/** One Snapshot's manifest and file paths, by id; callers never pass paths. */
export function readManifest(directory: string, id: string) {
  if (!decodeId(id))
    throw new SnapshotRefusal(
      "invalid_args",
      "Snapshot ID must be a UUID from snapshot list",
    );
  if (!existingSnapshotDirectory(directory))
    throw new SnapshotRefusal(
      "not_found",
      "Snapshot not found; run todo snapshot list",
    );
  const manifest = join(directory, `${id}.json`);
  const entry = lstatSync(manifest, { throwIfNoEntry: false });
  if (!entry)
    throw new SnapshotRefusal(
      "not_found",
      "Snapshot not found; run todo snapshot list",
    );
  if (!entry.isFile() || entry.isSymbolicLink())
    throw new SnapshotRefusal(
      "invalid_snapshot",
      "Snapshot must be a regular file",
    );
  if (!privateFile(manifest)) throw new Error("Snapshot manifest disappeared");
  const value = decodeManifest(JSON.parse(readFileSync(manifest, "utf8")));
  if (value.id !== id)
    throw new SnapshotRefusal(
      "invalid_snapshot",
      "Snapshot manifest ID does not match",
    );
  const database = privatePath(join(directory, `${id}.sqlite`));
  const data = lstatSync(database, { throwIfNoEntry: false });
  if (data) {
    if (!data.isFile() || data.isSymbolicLink())
      throw new SnapshotRefusal(
        "invalid_snapshot",
        "Snapshot must be a regular file",
      );
    if (!privateFile(database)) throw new Error("Snapshot file disappeared");
  }
  assertNoSnapshotSidecars(database);
  return { manifest, value: { ...value, path: database } };
}

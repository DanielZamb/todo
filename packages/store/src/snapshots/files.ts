import { randomUUID } from "node:crypto";
import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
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
import { Schema } from "effect";
import { checksum, copiedFacts, syncFile } from "../sqlite/owner-snapshot.ts";
import { privateFile, privatePath } from "../sqlite/paths.ts";
import { SnapshotRefusal } from "./refusal.ts";

const manifestName = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.json$/u;
const databaseName = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.sqlite$/u;
const stageName =
  /^(?:[a-f0-9-]{36}\.sqlite\.tmp|\.restore-[a-f0-9-]{36}\.sqlite)(?:-(?:wal|shm|journal))?$/u;
const decodeManifest = Schema.decodeUnknownSync(SnapshotManifest);
const decodeId = Schema.is(SnapshotId);
const decodeInstant = Schema.decodeUnknownSync(Instant);

export const snapshotDirectory = (databasePath: string) =>
  join(dirname(databasePath), "snapshots");

/** The private directory beside the database, created when it is missing. */
export function ensureSnapshotDirectory(databasePath: string) {
  const directory = snapshotDirectory(databasePath);
  try {
    mkdirSync(directory, { mode: 0o700 });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST"))
      throw error;
  }
  if (!lstatSync(directory).isDirectory())
    throw new SnapshotRefusal(
      "invalid_snapshot",
      "Snapshot directory must be a private directory",
    );
  privatePath(join(directory, "probe"));
  return directory;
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
    renameSync(temporary, path);
    published = true;
    syncFile(dirname(path));
  } finally {
    if (!published) unlinkSync(temporary);
  }
}

export const replaceManifest = (path: string, value: SnapshotManifest) =>
  writeJson(path, value);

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
      if (!lstatSync(manifest).isFile())
        throw new SnapshotRefusal(
          "invalid_snapshot",
          "Snapshot must be a regular file",
        );
      if (!privateFile(manifest))
        throw new Error("Snapshot manifest disappeared");
      const value = decodeManifest(JSON.parse(readFileSync(manifest, "utf8")));
      if (name !== `${value.id}.json`)
        throw new SnapshotRefusal(
          "invalid_snapshot",
          "Snapshot manifest ID does not match",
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
    if (stageName.test(name)) rmSync(path, { force: true });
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
  const value = decodeManifest(JSON.parse(readFileSync(manifest, "utf8")));
  if (value.id !== id)
    throw new SnapshotRefusal(
      "invalid_snapshot",
      "Snapshot manifest ID does not match",
    );
  const database = join(directory, `${id}.sqlite`);
  const data = lstatSync(database, { throwIfNoEntry: false });
  if (data && (!data.isFile() || data.isSymbolicLink()))
    throw new SnapshotRefusal(
      "invalid_snapshot",
      "Snapshot must be a regular file",
    );
  return { manifest, value: { ...value, path: database } };
}

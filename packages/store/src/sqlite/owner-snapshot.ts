import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { Schema } from "effect";
import { instant } from "../authority/model.ts";
import {
  SnapshotRefusal,
  snapshotDirectoryMessage,
} from "../snapshots/refusal.ts";
import { privateFile, privatePath } from "./paths.ts";
import type { Store } from "./store.ts";

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const readCounts = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({ profile: Schema.String, name: Schema.String, count }),
  ),
);
const readNumber = Schema.decodeUnknownSync(count);

export interface CopiedFacts {
  readonly schema_version: number;
  readonly seq: number;
  readonly task_counts: ReturnType<typeof readCounts>;
}

export function readCopiedFacts(db: Database): CopiedFacts {
  const schema_version = readNumber(
    db.query("PRAGMA user_version").values()[0]?.[0],
  );
  const seq = readNumber(
    db.query("SELECT coalesce(max(seq), 0) FROM op_log").values()[0]?.[0],
  );
  const hasTasks =
    db
      .query(
        "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'tasks'",
      )
      .values().length === 1;
  const task_counts = readCounts(
    db
      .query(
        hasTasks
          ? `SELECT p.id AS profile, p.name, count(t.id) AS count
         FROM profiles p LEFT JOIN tasks t ON t.profile_id = p.id
         GROUP BY p.id ORDER BY p.id`
          : "SELECT p.id AS profile, p.name, 0 AS count FROM profiles p ORDER BY p.id",
      )
      .all(),
  );
  return { schema_version, seq, task_counts };
}

export function copiedFacts(path: string): CopiedFacts {
  const db = new Database(path, { readonly: true, strict: true });
  try {
    return readCopiedFacts(db);
  } finally {
    db.close(true);
  }
}

export function syncFile(path: string) {
  if (process.platform === "win32" && lstatSync(path).isDirectory()) return;
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function checksum(path: string) {
  const hash = new Bun.CryptoHasher("sha256");
  const bytes = Buffer.allocUnsafe(1024 * 1024);
  const fd = openSync(path, "r");
  try {
    for (
      let length = readSync(fd, bytes);
      length > 0;
      length = readSync(fd, bytes)
    )
      hash.update(bytes.subarray(0, length));
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}

/**
 * The one Snapshot lifecycle: a private copy, its manifest and a durable
 * publication, with the attempt's own files removed on failure. `copy` is
 * the caller's access to the database, so a Snapshot can be taken under the
 * Writer, from a Store, or before a migration.
 */
export function publishOwnerSnapshot({
  databasePath,
  reason,
  now,
  copy: copySnapshot,
  facts: precomputedFacts,
}: {
  readonly databasePath: string;
  readonly reason: string;
  readonly now: () => number;
  readonly copy: (destination: string) => void;
  readonly facts?: CopiedFacts | undefined;
}) {
  const directory = join(dirname(databasePath), "snapshots");
  try {
    mkdirSync(directory, { mode: 0o700 });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST"))
      throw error;
  }
  // The same refusal as `ensureSnapshotDirectory`: a Purge reaches the folder
  // here first, and an Owner who cannot take a Snapshot there can repair it.
  if (!lstatSync(directory).isDirectory())
    throw new SnapshotRefusal("invalid_snapshot", snapshotDirectoryMessage);
  const id = randomUUID();
  const path = privatePath(join(directory, `${id}.sqlite`));
  const manifest = join(directory, `${id}.json`);
  let ownedCopy: string | undefined;
  let ownedManifest: string | undefined;
  const staged = `${path}.tmp`;
  const stagedManifest = `${manifest}.tmp`;
  try {
    copySnapshot(staged);
    ownedCopy = staged;
    const facts = precomputedFacts ?? copiedFacts(staged);
    const size = Number(privateFile(staged)?.size);
    if (!Number.isSafeInteger(size) || size <= 0)
      throw new Error("Missing staged Snapshot");
    const value = {
      id,
      created_at: instant(now()),
      schema_version: facts.schema_version,
      seq: facts.seq,
      size,
      reason,
      sha256: checksum(staged),
      path,
      task_counts: facts.task_counts,
    };
    syncFile(staged);
    renameSync(staged, path);
    ownedCopy = path;
    const fd = openSync(stagedManifest, "wx", 0o600);
    ownedManifest = stagedManifest;
    try {
      writeFileSync(fd, JSON.stringify(value, null, 2));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(stagedManifest, manifest);
    ownedManifest = manifest;
    syncFile(directory);
    return value;
  } catch (error) {
    const failures = [error];
    for (const owned of [ownedManifest, ownedCopy]) {
      if (!owned) continue;
      try {
        unlinkSync(owned);
      } catch (cleanup) {
        failures.push(cleanup);
      }
    }
    if (failures.length !== 1)
      throw new AggregateError(
        failures,
        "Snapshot publication and cleanup failed",
        { cause: error },
      );
    throw error;
  }
}

/** A Snapshot of a live Store, taken through its Snapshot queue by default. */
export function createOwnerSnapshot(
  store: Store,
  reason: string,
  now: () => number,
  copy = store.copySnapshot,
  facts?: CopiedFacts,
) {
  return publishOwnerSnapshot({
    databasePath: store.databasePath,
    reason,
    now,
    copy,
    ...(facts !== undefined ? { facts } : {}),
  });
}

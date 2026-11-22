import { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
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
import { privateFile, privatePath } from "./paths.ts";
import type { Store } from "./store.ts";

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const readCounts = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({ profile: Schema.String, name: Schema.String, count }),
  ),
);
const readNumber = Schema.decodeUnknownSync(count);

export function copiedFacts(path: string) {
  const db = new Database(path, { readonly: true, strict: true });
  try {
    const schema_version = readNumber(
      db.query("PRAGMA user_version").values()[0]?.[0],
    );
    const seq = readNumber(
      db.query("SELECT coalesce(max(seq), 0) FROM op_log").values()[0]?.[0],
    );
    const task_counts = readCounts(
      db
        .query(
          `SELECT p.id AS profile, p.name, count(t.id) AS count
         FROM profiles p LEFT JOIN tasks t ON t.profile_id = p.id
         GROUP BY p.id ORDER BY p.id`,
        )
        .all(),
    );
    return { schema_version, seq, task_counts };
  } finally {
    db.close(true);
  }
}

export function syncFile(path: string) {
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function checksum(path: string) {
  const hash = createHash("sha256");
  const bytes = Buffer.alloc(64 * 1024);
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

export function createOwnerSnapshot(
  store: Store,
  reason: string,
  now: () => number,
  copySnapshot = store.copySnapshot,
) {
  const directory = join(dirname(store.databasePath), "snapshots");
  try {
    mkdirSync(directory, { mode: 0o700 });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST"))
      throw error;
  }
  if (!lstatSync(directory).isDirectory())
    throw new Error("Snapshot directory must be a private directory");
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
    const facts = copiedFacts(staged);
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
      );
    throw error;
  }
}

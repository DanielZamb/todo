import { Database } from "bun:sqlite";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  makePrivateDirectory,
  makePrivateFile,
  syncFile,
} from "@todo/private-files";
import { sha256File } from "./staging.ts";
import { type MigrateHooks, MigrationRefusal } from "./types.ts";

const requiredC15Tables = [
  "profiles",
  "profile_deletions",
  "op_log",
  "tasks",
  "task_tags",
  "projects",
  "tags",
  "series",
  "task_dependencies",
  "owner",
  "credentials",
  "attachment_cleanup",
] as const;

export interface StagedSourceHandle {
  readonly stagedDbPath: string;
  readonly sourceDb: Database;
  readonly preDbSha256: string;
  readonly preWalSha256: string | null;
  readonly prePurgedJsonSha256: string | null;
  readonly sourceWalPath: string;
  readonly sourcePurgedJsonPath: string;
  verifySourceUnchanged(): {
    readonly dbPostSha256: string;
    readonly walPostSha256: string | null;
    readonly purgedJsonPostSha256: string | null;
  };
  close(): void;
}

function copyFileReadOnlyNoFollow(source: string, destination: string) {
  const srcFd = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(srcFd);
    if (!stat.isFile()) {
      throw new MigrationRefusal(
        "source_invalid",
        `Expected regular non-symlink source file: ${source}`,
        2,
      );
    }
    const dstFd = openSync(
      destination,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      0o600,
    );
    try {
      const buffer = Buffer.allocUnsafe(64 * 1024);
      let offset = 0;
      for (;;) {
        const bytesRead = readSync(srcFd, buffer, 0, buffer.length, offset);
        if (bytesRead === 0) break;
        let written = 0;
        while (written < bytesRead) {
          written += writeSync(dstFd, buffer, written, bytesRead - written);
        }
        offset += bytesRead;
      }
      fsyncSync(dstFd);
    } finally {
      closeSync(dstFd);
    }
  } finally {
    closeSync(srcFd);
  }
}

export function stageReadOnlyDbCopy(
  dbPath: string,
  stageDir: string,
  fileName: string,
): string {
  const stagedPath = join(stageDir, fileName);
  copyFileReadOnlyNoFollow(dbPath, stagedPath);
  const walPath = `${dbPath}-wal`;
  const walStat = lstatSync(walPath, { throwIfNoEntry: false });
  if (walStat) {
    if (walStat.isSymbolicLink() || !walStat.isFile()) {
      throw new MigrationRefusal(
        "verification_failed",
        `Expected regular non-symlink WAL file: ${walPath}`,
        1,
      );
    }
    copyFileReadOnlyNoFollow(walPath, `${stagedPath}-wal`);
  }
  let rw: Database | undefined;
  try {
    rw = new Database(stagedPath, { readwrite: true, strict: true });
    rw.exec(
      "PRAGMA busy_timeout = 5000; PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;",
    );
  } catch (error) {
    throw new MigrationRefusal(
      "verification_failed",
      `Could not stage target database copy for verification: ${error instanceof Error ? error.message : String(error)}`,
      1,
      { cause: error },
    );
  } finally {
    rw?.close(true);
  }
  makePrivateFile(stagedPath);
  return stagedPath;
}

export function stageSourceCopy(
  sourcePath: string,
  stageDir: string,
  hooks?: Pick<MigrateHooks, "afterSourceCopy">,
): StagedSourceHandle {
  const sourceWalPath = `${sourcePath}-wal`;
  const sourceShmPath = `${sourcePath}-shm`;
  const sourceJournalPath = `${sourcePath}-journal`;
  const sourcePurgedJsonPath = join(
    dirname(sourcePath),
    "snapshots",
    "purged.json",
  );

  if (lstatSync(sourceJournalPath, { throwIfNoEntry: false }) !== undefined) {
    throw new MigrationRefusal(
      "source_invalid",
      `Source has an unrecovered rollback journal (-journal); close candidate 15 cleanly first: ${sourceJournalPath}`,
      2,
    );
  }
  const shmStat = lstatSync(sourceShmPath, { throwIfNoEntry: false });
  if (shmStat && (shmStat.isSymbolicLink() || !shmStat.isFile())) {
    throw new MigrationRefusal(
      "source_invalid",
      `Source -shm sidecar must be a regular non-symlink file: ${sourceShmPath}`,
      2,
    );
  }

  const preDb = sha256File(sourcePath, "source_invalid");
  const walStat = lstatSync(sourceWalPath, { throwIfNoEntry: false });
  const preWal = walStat ? sha256File(sourceWalPath, "source_invalid") : null;
  const purgedStat = lstatSync(sourcePurgedJsonPath, { throwIfNoEntry: false });
  const prePurged = purgedStat
    ? sha256File(sourcePurgedJsonPath, "source_invalid")
    : null;

  const copyDir = join(stageDir, "source-copy");
  makePrivateDirectory(copyDir);
  const stagedDbPath = join(copyDir, "source.db");
  const stagedWalPath = `${stagedDbPath}-wal`;

  copyFileReadOnlyNoFollow(sourcePath, stagedDbPath);
  if (preWal) copyFileReadOnlyNoFollow(sourceWalPath, stagedWalPath);
  syncFile(copyDir);

  hooks?.afterSourceCopy?.();

  const checkStability = () => {
    const nowDb = sha256File(sourcePath, "source_invalid");
    if (nowDb.sha256 !== preDb.sha256 || nowDb.bytes !== preDb.bytes) {
      throw new MigrationRefusal(
        "source_modified_concurrently",
        "Source database changed during migration; stop candidate 15 and retry",
        2,
      );
    }
    const nowWalStat = lstatSync(sourceWalPath, { throwIfNoEntry: false });
    const nowWal = nowWalStat
      ? sha256File(sourceWalPath, "source_invalid")
      : null;
    if (
      (preWal === null) !== (nowWal === null) ||
      (preWal &&
        nowWal &&
        (nowWal.sha256 !== preWal.sha256 || nowWal.bytes !== preWal.bytes))
    ) {
      throw new MigrationRefusal(
        "source_modified_concurrently",
        "Source WAL changed during migration; stop candidate 15 and retry",
        2,
      );
    }
    const nowPurgedStat = lstatSync(sourcePurgedJsonPath, {
      throwIfNoEntry: false,
    });
    const nowPurged = nowPurgedStat
      ? sha256File(sourcePurgedJsonPath, "source_invalid")
      : null;
    if (
      (prePurged === null) !== (nowPurged === null) ||
      (prePurged &&
        nowPurged &&
        (nowPurged.sha256 !== prePurged.sha256 ||
          nowPurged.bytes !== prePurged.bytes))
    ) {
      throw new MigrationRefusal(
        "source_modified_concurrently",
        "Source purged.json changed during migration; stop candidate 15 and retry",
        2,
      );
    }
    return {
      dbPostSha256: nowDb.sha256,
      walPostSha256: nowWal?.sha256 ?? null,
      purgedJsonPostSha256: nowPurged?.sha256 ?? null,
    };
  };

  checkStability();

  // Fold committed WAL frames cleanly inside the disposable stage copy only.
  let rw: Database | undefined;
  try {
    rw = new Database(stagedDbPath, { readwrite: true, strict: true });
    rw.exec("PRAGMA busy_timeout = 5000;");
    rw.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    const appId = rw
      .query<{ application_id: number }, []>("PRAGMA application_id")
      .get()?.application_id;
    if (appId !== 0) {
      throw new MigrationRefusal(
        "source_invalid",
        `Expected candidate 15 source application_id = 0, got ${String(appId)}`,
        2,
      );
    }
    const version = rw
      .query<{ user_version: number }, []>("PRAGMA user_version")
      .get()?.user_version;
    if (version !== 7) {
      throw new MigrationRefusal(
        "source_invalid",
        `Expected candidate 15 schema user_version = 7, got ${String(version)}`,
        2,
      );
    }
    const integrity = rw
      .query<{ integrity_check: string }, []>("PRAGMA integrity_check")
      .get()?.integrity_check;
    if (integrity !== "ok") {
      throw new MigrationRefusal(
        "source_invalid",
        `Source database integrity_check failed: ${String(integrity)}`,
        2,
      );
    }
    const fkErrors = rw.query("PRAGMA foreign_key_check").all();
    if (fkErrors.length > 0) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source database violates foreign keys (${fkErrors.length} rows)`,
        2,
      );
    }
    const tables = new Set(
      rw
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_schema WHERE type = 'table'",
        )
        .all()
        .map((row) => row.name),
    );
    for (const table of requiredC15Tables) {
      if (!tables.has(table)) {
        throw new MigrationRefusal(
          "source_invalid",
          `Source database missing candidate 15 table: ${table}`,
          2,
        );
      }
    }
  } catch (error) {
    if (error instanceof MigrationRefusal) throw error;
    throw new MigrationRefusal(
      "source_invalid",
      `Source is not a valid candidate 15 SQLite database: ${error instanceof Error ? error.message : String(error)}`,
      2,
      { cause: error },
    );
  } finally {
    rw?.close(true);
  }
  makePrivateFile(stagedDbPath);

  let ro: Database | undefined;
  try {
    ro = new Database(stagedDbPath, { readonly: true, strict: true });
    ro.exec("PRAGMA query_only = 1; PRAGMA foreign_keys = ON;");
  } catch (error) {
    ro?.close(true);
    throw new MigrationRefusal(
      "source_invalid",
      `Could not open staged source copy read-only: ${error instanceof Error ? error.message : String(error)}`,
      2,
      { cause: error },
    );
  }

  let closed = false;
  return {
    stagedDbPath,
    sourceDb: ro,
    preDbSha256: preDb.sha256,
    preWalSha256: preWal?.sha256 ?? null,
    prePurgedJsonSha256: prePurged?.sha256 ?? null,
    sourceWalPath,
    sourcePurgedJsonPath,
    verifySourceUnchanged: checkStability,
    close() {
      if (closed) return;
      closed = true;
      ro?.close(true);
    },
  };
}

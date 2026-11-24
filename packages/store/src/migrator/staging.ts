import { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  rmSync,
  type Stats,
  unlinkSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { syncFile } from "../sqlite/owner-snapshot.ts";
import { type MigrateHooks, MigrationRefusal } from "./types.ts";

const reservedSuffix =
  /(?:-wal|-shm|-journal|\.owner|\.cursor-key|\.credentials)$/iu;
const uid = process.getuid?.();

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

export interface ResolvedPaths {
  readonly sourcePath: string;
  readonly targetPath: string;
  readonly sourceAttachmentsDir: string;
  readonly targetAttachmentsDir: string;
}

export interface TargetEmptyState {
  readonly targetDirExisted: boolean;
  readonly snapshotsDirExisted: boolean;
  readonly attachmentsDirExisted: boolean;
}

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

function insideOrSame(a: string, b: string) {
  const r = relative(a, b);
  return (
    r === "" || (!isAbsolute(r) && r !== ".." && !r.startsWith(`..${sep}`))
  );
}

function canonicalizePath(p: string): string {
  let cursor = resolve(p);
  const tail: string[] = [];
  for (;;) {
    if (lstatSync(cursor, { throwIfNoEntry: false }) !== undefined) {
      const real = realpathSync(cursor);
      return tail.length === 0 ? real : join(real, ...tail.reverse());
    }
    const parent = dirname(cursor);
    if (parent === cursor) {
      return tail.length === 0 ? cursor : join(cursor, ...tail.reverse());
    }
    tail.push(basename(cursor));
    cursor = parent;
  }
}

function checkPrivateDir(path: string, stats: Stats, label: string) {
  if (
    !stats.isDirectory() ||
    (uid !== undefined && stats.uid !== uid) ||
    (stats.mode & 0o7777) !== 0o700
  ) {
    throw new MigrationRefusal(
      "target_not_empty",
      `${label} must be a private 0700 directory owned by current user: ${path}`,
      2,
    );
  }
}

export function isReservedDatabaseName(path: string) {
  const name = basename(path);
  return (
    !path ||
    path === ":memory:" ||
    name.length === 0 ||
    reservedSuffix.test(name)
  );
}

/**
 * Streams a regular non-symlink file opened `O_RDONLY | O_NOFOLLOW` to compute
 * its SHA-256 hex digest and exact byte length without altering mtime or data.
 */
export function sha256File(
  path: string,
  errorCode: "source_invalid" | "verification_failed" = "source_invalid",
): { readonly sha256: string; readonly bytes: number } {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) {
    throw new MigrationRefusal(
      errorCode === "source_invalid" ? "source_not_found" : errorCode,
      `File not found: ${path}`,
      errorCode === "source_invalid" ? 2 : 1,
    );
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new MigrationRefusal(
      errorCode,
      `Expected regular non-symlink file: ${path}`,
      errorCode === "source_invalid" ? 2 : 1,
    );
  }
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    throw new MigrationRefusal(
      errorCode,
      `Cannot open file read-only: ${path}`,
      errorCode === "source_invalid" ? 2 : 1,
      { cause: error },
    );
  }
  try {
    const fdStat = fstatSync(fd);
    if (!fdStat.isFile()) {
      throw new MigrationRefusal(
        errorCode,
        `File changed to non-regular file during read: ${path}`,
        errorCode === "source_invalid" ? 2 : 1,
      );
    }
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let total = 0;
    for (;;) {
      const n = readSync(fd, buffer, 0, buffer.length, total);
      if (n === 0) break;
      hash.update(buffer.subarray(0, n));
      total += n;
    }
    return { sha256: hash.digest("hex"), bytes: total };
  } finally {
    closeSync(fd);
  }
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
  chmodSync(stagedPath, 0o600);
  return stagedPath;
}

export function validateMigrationPaths(input: {
  readonly sourcePath: string;
  readonly targetPath: string;
  readonly sourceAttachmentsDir?: string | undefined;
  readonly targetAttachmentsDir?: string | undefined;
  readonly requireEmptyTarget: boolean;
}): ResolvedPaths {
  if (!isAbsolute(input.sourcePath)) {
    throw new MigrationRefusal(
      "invalid_args",
      `--source must be an absolute path: ${input.sourcePath}`,
      2,
    );
  }
  if (!isAbsolute(input.targetPath)) {
    throw new MigrationRefusal(
      "invalid_args",
      `--target must be an absolute path: ${input.targetPath}`,
      2,
    );
  }
  if (isReservedDatabaseName(input.sourcePath)) {
    throw new MigrationRefusal(
      "invalid_args",
      `--source must be a primary database path: ${input.sourcePath}`,
      2,
    );
  }
  if (isReservedDatabaseName(input.targetPath)) {
    throw new MigrationRefusal(
      "invalid_args",
      `--target must be a primary database path: ${input.targetPath}`,
      2,
    );
  }
  const sourceStat = lstatSync(input.sourcePath, { throwIfNoEntry: false });
  if (!sourceStat) {
    throw new MigrationRefusal(
      "source_not_found",
      `Source database does not exist: ${input.sourcePath}`,
      2,
    );
  }
  if (sourceStat.isSymbolicLink() || !sourceStat.isFile()) {
    throw new MigrationRefusal(
      "source_invalid",
      `Source database must be a regular non-symlink file: ${input.sourcePath}`,
      2,
    );
  }
  const sourceParent = realpathSync(dirname(input.sourcePath));
  const sourcePath = join(sourceParent, basename(input.sourcePath));

  const resolvedTargetDir = resolve(dirname(input.targetPath));
  const targetDirStat = lstatSync(resolvedTargetDir, { throwIfNoEntry: false });
  if (targetDirStat?.isSymbolicLink()) {
    throw new MigrationRefusal(
      "invalid_args",
      `Target directory must not be a symbolic link: ${resolvedTargetDir}`,
      2,
    );
  }
  const targetParent = canonicalizePath(resolvedTargetDir);
  const targetPath = join(targetParent, basename(input.targetPath));

  if (sourcePath === targetPath || sourceParent === targetParent) {
    throw new MigrationRefusal(
      "invalid_args",
      "Source and target databases must be in separate directories",
      2,
    );
  }
  if (
    insideOrSame(sourceParent, targetParent) ||
    insideOrSame(targetParent, sourceParent)
  ) {
    throw new MigrationRefusal(
      "invalid_args",
      "Source and target directories must not overlap",
      2,
    );
  }

  const rawSourceAtt =
    input.sourceAttachmentsDir ?? join(sourceParent, "attachments");
  const rawTargetAtt =
    input.targetAttachmentsDir ?? join(targetParent, "attachments");
  if (!isAbsolute(rawSourceAtt)) {
    throw new MigrationRefusal(
      "invalid_args",
      `--source-attachments must be absolute: ${rawSourceAtt}`,
      2,
    );
  }
  if (!isAbsolute(rawTargetAtt)) {
    throw new MigrationRefusal(
      "invalid_args",
      `--target-attachments must be absolute: ${rawTargetAtt}`,
      2,
    );
  }
  const resolvedSourceAtt = resolve(rawSourceAtt);
  const sourceAttStat = lstatSync(resolvedSourceAtt, { throwIfNoEntry: false });
  if (sourceAttStat?.isSymbolicLink()) {
    throw new MigrationRefusal(
      "source_invalid",
      `Source attachments directory must not be a symbolic link: ${rawSourceAtt}`,
      2,
    );
  }
  const sourceAttachmentsDir = canonicalizePath(resolvedSourceAtt);
  const resolvedTargetAtt = resolve(rawTargetAtt);
  const targetAttStat = lstatSync(resolvedTargetAtt, { throwIfNoEntry: false });
  if (targetAttStat?.isSymbolicLink()) {
    throw new MigrationRefusal(
      "invalid_args",
      `Target attachments directory must not be a symbolic link: ${rawTargetAtt}`,
      2,
    );
  }
  const targetAttachmentsDir = canonicalizePath(resolvedTargetAtt);
  if (
    insideOrSame(sourceAttachmentsDir, targetAttachmentsDir) ||
    insideOrSame(targetAttachmentsDir, sourceAttachmentsDir)
  ) {
    throw new MigrationRefusal(
      "invalid_args",
      "Source and target attachment directories must be distinct and non-overlapping",
      2,
    );
  }

  if (!input.requireEmptyTarget) {
    const targetStat = lstatSync(targetPath, { throwIfNoEntry: false });
    if (!targetStat || targetStat.isSymbolicLink() || !targetStat.isFile()) {
      throw new MigrationRefusal(
        "invalid_args",
        `Target database does not exist for verification: ${targetPath}`,
        2,
      );
    }
  }

  return {
    sourcePath,
    targetPath,
    sourceAttachmentsDir,
    targetAttachmentsDir,
  };
}

export function assertTargetEmpty(
  targetPath: string,
  targetAttachmentsDir: string,
): TargetEmptyState {
  const targetDir = dirname(targetPath);
  const targetDirStat = lstatSync(targetDir, { throwIfNoEntry: false });
  if (targetDirStat) {
    if (targetDirStat.isSymbolicLink()) {
      throw new MigrationRefusal(
        "target_not_empty",
        `Target directory must not be a symlink: ${targetDir}`,
        2,
      );
    }
    checkPrivateDir(targetDir, targetDirStat, "Target directory");
  }

  const forbiddenFiles = [
    targetPath,
    `${targetPath}-wal`,
    `${targetPath}-shm`,
    `${targetPath}-journal`,
    `${targetPath}.owner`,
    `${targetPath}.cursor-key`,
    `${targetPath}.credentials`,
  ];
  for (const path of forbiddenFiles) {
    if (lstatSync(path, { throwIfNoEntry: false }) !== undefined) {
      throw new MigrationRefusal(
        "target_not_empty",
        `Target already contains initialized artifact: ${path}`,
        2,
      );
    }
  }

  const snapshotsDir = join(targetDir, "snapshots");
  const snapshotsStat = lstatSync(snapshotsDir, { throwIfNoEntry: false });
  if (snapshotsStat) {
    if (snapshotsStat.isSymbolicLink()) {
      throw new MigrationRefusal(
        "target_not_empty",
        `Target snapshots directory must not be a symlink: ${snapshotsDir}`,
        2,
      );
    }
    checkPrivateDir(snapshotsDir, snapshotsStat, "Target snapshots directory");
    const existingSnapshots = readdirSync(snapshotsDir);
    if (existingSnapshots.length > 0) {
      throw new MigrationRefusal(
        "target_not_empty",
        `Target snapshots directory is not empty: ${snapshotsDir}`,
        2,
      );
    }
  }

  const attStat = lstatSync(targetAttachmentsDir, { throwIfNoEntry: false });
  if (attStat) {
    if (attStat.isSymbolicLink()) {
      throw new MigrationRefusal(
        "target_not_empty",
        `Target attachments path must not be a symlink: ${targetAttachmentsDir}`,
        2,
      );
    }
    checkPrivateDir(
      targetAttachmentsDir,
      attStat,
      "Target attachments directory",
    );
    if (readdirSync(targetAttachmentsDir).length > 0) {
      throw new MigrationRefusal(
        "target_not_empty",
        `Target attachments directory is not empty: ${targetAttachmentsDir}`,
        2,
      );
    }
  }

  return {
    targetDirExisted: targetDirStat !== undefined,
    snapshotsDirExisted: snapshotsStat !== undefined,
    attachmentsDirExisted: attStat !== undefined,
  };
}

export function createStagingArea(
  targetPath: string,
  dryRun: boolean,
  emptyState?: TargetEmptyState,
) {
  if (dryRun) {
    const dir = join(
      realpathSync(tmpdir()),
      `todo-migrate-dry-${randomUUID()}`,
    );
    mkdirSync(dir, { mode: 0o700 });
    return {
      stageDir: dir,
      cleanup() {
        rmSync(dir, { recursive: true, force: true });
      },
    };
  }
  const targetDir = dirname(targetPath);
  if (!emptyState?.targetDirExisted) {
    mkdirSync(targetDir, { mode: 0o700, recursive: true });
  }
  const dirStat = lstatSync(targetDir);
  checkPrivateDir(targetDir, dirStat, "Target directory");
  const canonicalTargetDir = realpathSync(targetDir);
  const stageDir = join(canonicalTargetDir, `.migrate-stage-${randomUUID()}`);
  mkdirSync(stageDir, { mode: 0o700 });
  return {
    stageDir,
    cleanup() {
      rmSync(stageDir, { recursive: true, force: true });
    },
  };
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
  mkdirSync(copyDir, { mode: 0o700 });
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
  chmodSync(stagedDbPath, 0o600);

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

export function cleanRemoveFileIfExists(path: string) {
  if (lstatSync(path, { throwIfNoEntry: false }) !== undefined) {
    unlinkSync(path);
  }
}

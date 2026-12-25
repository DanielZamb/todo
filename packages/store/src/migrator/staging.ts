import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  rmSync,
  type Stats,
  unlinkSync,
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
import { hasPrivateMode, makePrivateDirectory } from "@todo/private-files";
import { MigrationRefusal } from "./types.ts";

const reservedSuffix =
  /(?:-wal|-shm|-journal|\.owner|\.cursor-key|\.host-id|\.credentials)$/iu;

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
  if (!stats.isDirectory() || !hasPrivateMode(path, stats, 0o700)) {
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
    `${targetPath}.host-id`,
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
    makePrivateDirectory(dir);
    return {
      stageDir: dir,
      cleanup() {
        rmSync(dir, { recursive: true, force: true });
      },
    };
  }
  const targetDir = dirname(targetPath);
  if (!emptyState?.targetDirExisted) {
    makePrivateDirectory(targetDir, { recursive: true });
  }
  const dirStat = lstatSync(targetDir);
  checkPrivateDir(targetDir, dirStat, "Target directory");
  const canonicalTargetDir = realpathSync(targetDir);
  const stageDir = join(canonicalTargetDir, `.migrate-stage-${randomUUID()}`);
  makePrivateDirectory(stageDir);
  return {
    stageDir,
    cleanup() {
      rmSync(stageDir, { recursive: true, force: true });
    },
  };
}

export function cleanRemoveFileIfExists(path: string) {
  if (lstatSync(path, { throwIfNoEntry: false }) !== undefined) {
    unlinkSync(path);
  }
}

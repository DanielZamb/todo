import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  writeSync,
} from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import {
  type Attachment,
  attachmentImageLimit,
  type ImageMime,
  type ProfileId,
  type TaskId,
} from "@todo/domain";
import type { Event, TaskHistoryRedacted } from "@todo/domain/history";
import {
  hasPrivateMode,
  makePrivateDirectory,
  syncFile,
} from "@todo/private-files";
import { imageExtension, imageMime } from "../attachments/image-format.ts";
import { hexKey } from "../attachments/purge-cleanup.ts";
import { sha256File } from "./staging.ts";
import { type AttachmentCopyReceipt, MigrationRefusal } from "./types.ts";

const allowedExtensions = new Set<string>(Object.values(imageExtension));
const hexSegment = /^(?:[a-f0-9]{2})+$/u;

export interface ManagedLocation {
  readonly profileSegment: string;
  readonly taskSegment: string;
  readonly attachmentSegment: string;
  readonly ext: string;
  readonly filename: string;
}

export interface ManagedAttachmentRef {
  readonly key: string;
  readonly profileId: ProfileId;
  readonly profileSegment: string;
  readonly taskId: TaskId;
  readonly taskSegment: string;
  readonly attachmentId: string;
  readonly ext: string;
  readonly filename: string;
  readonly sourcePath: string;
  readonly targetPath: string;
  readonly expectedByteSize?: number | undefined;
  active: boolean;
}

export interface AttachmentCollector {
  readonly references: Map<string, ManagedAttachmentRef>;
  unmanagedOrLinkCount: number;
}

export function createAttachmentCollector(): AttachmentCollector {
  return { references: new Map(), unmanagedOrLinkCount: 0 };
}

export function parseManagedLocation(
  root: string,
  filePath: string,
  taskId: TaskId,
  attachmentId: string,
): ManagedLocation | null {
  const resolvedRoot = resolve(root);
  const resolvedFile = resolve(filePath);
  const rel = relative(resolvedRoot, resolvedFile);
  if (!rel || rel.startsWith("..") || rel.startsWith(sep)) return null;
  const pieces = rel.split(sep);
  if (pieces.length !== 3) return null;
  const [profileSegment, taskSegment, filename] = pieces;
  if (
    !profileSegment ||
    !hexSegment.test(profileSegment) ||
    taskSegment !== hexKey(taskId) ||
    !filename
  ) {
    return null;
  }
  const attachmentSegment = hexKey(attachmentId);
  const dot = filename.lastIndexOf(".");
  if (dot <= 0) return null;
  const stem = filename.slice(0, dot);
  const ext = filename.slice(dot + 1);
  if (stem !== attachmentSegment || !allowedExtensions.has(ext)) return null;
  if (
    resolvedFile !== join(resolvedRoot, profileSegment, taskSegment, filename)
  ) {
    return null;
  }
  return { profileSegment, taskSegment, attachmentSegment, ext, filename };
}

/** With "/" on every platform, because it is compared with keys that are built that way. */
const managedKey = (location: ManagedLocation) =>
  `${location.profileSegment}/${location.taskSegment}/${location.filename}`;

export function relocateTaskAttachments<
  T extends {
    readonly id: TaskId;
    readonly profile_id: ProfileId;
    readonly attachments?: readonly Attachment[] | undefined;
  },
>(
  task: T,
  sourceRoot: string,
  targetRoot: string,
  collector: AttachmentCollector,
  active: boolean,
): T {
  const attachments = task.attachments;
  if (!attachments || attachments.length === 0) return task;
  const resolvedSource = resolve(sourceRoot);
  const resolvedTarget = resolve(targetRoot);
  let changed = false;
  const nextAttachments = attachments.map((attachment) => {
    if (attachment.kind !== "image") {
      collector.unmanagedOrLinkCount++;
      return attachment;
    }
    const location = parseManagedLocation(
      resolvedSource,
      attachment.path,
      task.id,
      attachment.id,
    );
    if (!location) {
      collector.unmanagedOrLinkCount++;
      return attachment;
    }
    const relPath = managedKey(location);
    const sourcePath = join(resolvedSource, relPath);
    const targetPath = join(resolvedTarget, relPath);
    const existing = collector.references.get(relPath);
    if (existing) {
      if (active) existing.active = true;
    } else {
      collector.references.set(relPath, {
        key: relPath,
        profileId: task.profile_id,
        profileSegment: location.profileSegment,
        taskId: task.id,
        taskSegment: location.taskSegment,
        attachmentId: attachment.id,
        ext: location.ext,
        filename: location.filename,
        sourcePath,
        targetPath,
        expectedByteSize:
          "byte_size" in attachment ? attachment.byte_size : undefined,
        active,
      });
    }
    if (attachment.path !== targetPath) {
      changed = true;
      return { ...attachment, path: targetPath };
    }
    return attachment;
  });
  return changed ? { ...task, attachments: nextAttachments } : task;
}

export function markActiveTargetAttachments(
  task: {
    readonly id: TaskId;
    readonly attachments?: readonly Attachment[] | undefined;
  },
  targetRoot: string,
  collector: AttachmentCollector,
) {
  const attachments = task.attachments;
  if (!attachments || attachments.length === 0) return;
  const resolvedTarget = resolve(targetRoot);
  for (const attachment of attachments) {
    if (attachment.kind !== "image") continue;
    const location = parseManagedLocation(
      resolvedTarget,
      attachment.path,
      task.id,
      attachment.id,
    );
    if (!location) continue;
    const relPath = managedKey(location);
    const existing = collector.references.get(relPath);
    if (existing) existing.active = true;
  }
}

export function relocateEventAttachments<E extends Event | TaskHistoryRedacted>(
  event: E,
  sourceRoot: string,
  targetRoot: string,
  collector: AttachmentCollector,
): E {
  const reloc = <
    T extends {
      readonly id: TaskId;
      readonly profile_id: ProfileId;
      readonly attachments?: readonly Attachment[] | undefined;
    },
  >(
    task: T,
  ) => relocateTaskAttachments(task, sourceRoot, targetRoot, collector, false);

  switch (event.kind) {
    case "TaskCreated":
    case "TaskMovedIn":
    case "TaskMovedOut":
      return { ...event, task: reloc(event.task) };
    case "TaskEdited":
    case "TaskReopened":
    case "TaskDeleted":
    case "AttachmentAdded":
    case "AttachmentRemoved":
      return {
        ...event,
        before: reloc(event.before),
        after: reloc(event.after),
      };
    case "TaskCompleted":
    case "TaskCancelled":
      return {
        ...event,
        before: reloc(event.before),
        after: reloc(event.after),
        next_occurrences: event.next_occurrences.map(reloc),
      };
    case "TaskPurged":
      return { ...event, before: reloc(event.before) };
    case "TaskReverted":
      return {
        ...event,
        tasks: event.tasks.map(({ before, after }) => ({
          before: before === null ? null : reloc(before),
          after: after === null ? null : reloc(after),
        })),
      };
    case "TaskHistoryRedacted":
      return {
        ...event,
        replay: {
          ...event.replay,
          tasks: event.replay.tasks.map(({ before, after }) => ({
            before: before === null ? null : reloc(before),
            after: after === null ? null : reloc(after),
          })),
        },
      };
    case "DependencyAdded":
    case "DependencyRemoved":
      return event;
  }
}

function readManagedBytesNoFollow(path: string, expectedExt: string) {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry) return { kind: "missing" } as const;
  if (entry.isSymbolicLink() || !entry.isFile() || entry.nlink !== 1) {
    return {
      kind: "invalid",
      reason: `Expected regular single-link non-symlink image file: ${path}`,
    } as const;
  }
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) {
      return {
        kind: "invalid",
        reason: `Image changed to unsafe file type during read: ${path}`,
      } as const;
    }
    if (stat.size <= 0 || stat.size > attachmentImageLimit) {
      return {
        kind: "invalid",
        reason: `Image size ${stat.size} out of bounds (1..${attachmentImageLimit}): ${path}`,
      } as const;
    }
    const bytes = Buffer.allocUnsafe(stat.size);
    let offset = 0;
    while (offset < stat.size) {
      const n = readSync(fd, bytes, offset, stat.size - offset, offset);
      if (n === 0) break;
      offset += n;
    }
    if (offset !== stat.size) {
      return {
        kind: "invalid",
        reason: `Short read on image file: ${path}`,
      } as const;
    }
    const detectedMime: ImageMime | null = imageMime(bytes);
    if (detectedMime === null || imageExtension[detectedMime] !== expectedExt) {
      return {
        kind: "invalid",
        reason: `Image content does not match extension .${expectedExt}: ${path}`,
      } as const;
    }
    return { kind: "ok", bytes } as const;
  } finally {
    closeSync(fd);
  }
}

function ensurePrivateDir(path: string) {
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (!existing) {
    makePrivateDirectory(path);
  }
  const stat = lstatSync(path);
  if (
    stat.isSymbolicLink() ||
    !stat.isDirectory() ||
    !hasPrivateMode(path, stat, 0o700)
  ) {
    throw new MigrationRefusal(
      "verification_failed",
      `Attachment directory must be a private 0700 directory: ${path}`,
      1,
    );
  }
}

function writeManagedFileExclusive(path: string, bytes: Buffer) {
  const fd = openSync(
    path,
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_EXCL |
      constants.O_NOFOLLOW,
    0o600,
  );
  try {
    let written = 0;
    while (written < bytes.length) {
      written += writeSync(fd, bytes, written, bytes.length - written);
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function copyManagedAttachments(input: {
  readonly sourceAttachmentsDir: string;
  readonly stagedAttachmentsDir: string;
  readonly references: ReadonlyMap<string, ManagedAttachmentRef>;
  readonly purgedTaskIds: ReadonlySet<TaskId>;
  readonly c15CleanupPairs: ReadonlySet<string>;
  readonly allowMissingAttachments: boolean;
  readonly dryRun: boolean;
}) {
  const warnings: string[] = [];
  const items: AttachmentCopyReceipt[] = [];
  let copiedBytes = 0;
  let missingActiveCount = 0;
  let missingHistoricalCount = 0;
  let orphanedSkippedCount = 0;

  const purgedTaskSegments = new Set<string>(
    [...input.purgedTaskIds].map((id) => hexKey(id)),
  );
  const cleanupPairKeys = new Set<string>();
  for (const pair of input.c15CleanupPairs) cleanupPairKeys.add(pair);

  const sortedRefs = [...input.references.values()].sort((a, b) =>
    a.key.localeCompare(b.key),
  );
  const referencedKeys = new Set<string>();

  if (!input.dryRun) {
    ensurePrivateDir(input.stagedAttachmentsDir);
  }

  for (const ref of sortedRefs) {
    const pairKey = `${ref.profileSegment}/${ref.taskSegment}`;
    if (input.purgedTaskIds.has(ref.taskId) || cleanupPairKeys.has(pairKey)) {
      continue;
    }
    referencedKeys.add(ref.key);

    // Check symlink safety along profile/task directories inside sourceAttachmentsDir.
    const profileDir = join(input.sourceAttachmentsDir, ref.profileSegment);
    const taskDir = join(profileDir, ref.taskSegment);
    const profileStat = lstatSync(profileDir, { throwIfNoEntry: false });
    const taskStat = lstatSync(taskDir, { throwIfNoEntry: false });
    if (profileStat?.isSymbolicLink() || taskStat?.isSymbolicLink()) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source attachment directory contains symbolic link: ${ref.sourcePath}`,
        2,
      );
    }

    const loaded = readManagedBytesNoFollow(ref.sourcePath, ref.ext);
    if (loaded.kind === "invalid") {
      if (ref.active && !input.allowMissingAttachments) {
        throw new MigrationRefusal("missing_attachment", loaded.reason, 1);
      }
      if (ref.active) {
        missingActiveCount++;
        warnings.push(
          `Missing/corrupt active attachment skipped: ${loaded.reason}`,
        );
      } else {
        missingHistoricalCount++;
        warnings.push(
          `Missing/corrupt historical-only attachment skipped: ${loaded.reason}`,
        );
      }
      continue;
    }
    if (loaded.kind === "missing") {
      const msg = `Missing managed image file for ${ref.active ? "active" : "historical"} task ${ref.taskId}: ${ref.sourcePath}`;
      if (ref.active && !input.allowMissingAttachments) {
        throw new MigrationRefusal("missing_attachment", msg, 1);
      }
      if (ref.active) missingActiveCount++;
      else missingHistoricalCount++;
      warnings.push(msg);
      continue;
    }

    if (
      ref.expectedByteSize !== undefined &&
      loaded.bytes.length !== ref.expectedByteSize
    ) {
      const msg = `Managed image byte_size mismatch for task ${ref.taskId} (${loaded.bytes.length} vs ${ref.expectedByteSize}): ${ref.sourcePath}`;
      if (ref.active && !input.allowMissingAttachments) {
        throw new MigrationRefusal("missing_attachment", msg, 1);
      }
      if (ref.active) missingActiveCount++;
      else missingHistoricalCount++;
      warnings.push(msg);
      continue;
    }

    const srcDigest = sha256File(ref.sourcePath, "source_invalid");
    let dstDigest = srcDigest;
    if (!input.dryRun) {
      const dstProfileDir = join(
        input.stagedAttachmentsDir,
        ref.profileSegment,
      );
      const dstTaskDir = join(dstProfileDir, ref.taskSegment);
      ensurePrivateDir(dstProfileDir);
      ensurePrivateDir(dstTaskDir);
      const dstFile = join(dstTaskDir, ref.filename);
      writeManagedFileExclusive(dstFile, loaded.bytes);
      syncFile(dstTaskDir);
      syncFile(dstProfileDir);
      dstDigest = sha256File(dstFile, "verification_failed");
      if (
        dstDigest.sha256 !== srcDigest.sha256 ||
        dstDigest.bytes !== srcDigest.bytes
      ) {
        throw new MigrationRefusal(
          "verification_failed",
          `Copied attachment checksum mismatch for ${ref.key}`,
          1,
        );
      }
    }
    copiedBytes += dstDigest.bytes;
    items.push({
      profile_id: ref.profileId,
      profile_segment: ref.profileSegment,
      task_id: ref.taskId,
      attachment_id: ref.attachmentId,
      ext: ref.ext,
      bytes: dstDigest.bytes,
      source_sha256: srcDigest.sha256,
      target_sha256: dstDigest.sha256,
      active: ref.active,
    });
  }

  if (!input.dryRun) syncFile(input.stagedAttachmentsDir);

  // Walk sourceAttachmentsDir read-only to report unreferenced non-purged orphans without copying.
  const rootStat = lstatSync(input.sourceAttachmentsDir, {
    throwIfNoEntry: false,
  });
  if (rootStat) {
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source attachments path is not a regular directory: ${input.sourceAttachmentsDir}`,
        2,
      );
    }
    const base = realpathSync(input.sourceAttachmentsDir);
    for (const profileSeg of readdirSync(base)) {
      const pDir = join(base, profileSeg);
      const pStat = lstatSync(pDir);
      if (pStat.isSymbolicLink()) {
        orphanedSkippedCount++;
        warnings.push(
          `Orphaned symlink skipped in source attachments: ${pDir}`,
        );
        continue;
      }
      if (!pStat.isDirectory()) {
        orphanedSkippedCount++;
        warnings.push(`Orphaned file skipped in source attachments: ${pDir}`);
        continue;
      }
      for (const taskSeg of readdirSync(pDir)) {
        const tDir = join(pDir, taskSeg);
        const tStat = lstatSync(tDir);
        if (tStat.isSymbolicLink() || !tStat.isDirectory()) {
          orphanedSkippedCount++;
          warnings.push(
            `Orphaned entry skipped in source attachments: ${tDir}`,
          );
          continue;
        }
        const pairKey = `${profileSeg}/${taskSeg}`;
        if (purgedTaskSegments.has(taskSeg) || cleanupPairKeys.has(pairKey)) {
          continue;
        }
        for (const filename of readdirSync(tDir)) {
          const relKey = `${profileSeg}/${taskSeg}/${filename}`;
          if (!referencedKeys.has(relKey)) {
            orphanedSkippedCount++;
            warnings.push(
              `Orphaned unreferenced attachment skipped: ${relKey}`,
            );
          }
        }
      }
    }
  }

  return {
    items,
    copiedBytes,
    missingActiveCount,
    missingHistoricalCount,
    orphanedSkippedCount,
    warnings,
  };
}

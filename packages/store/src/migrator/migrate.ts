import { Database } from "bun:sqlite";
import { existsSync, lstatSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { Task, type TaskId } from "@todo/domain";
import type { Event, TaskHistoryRedacted } from "@todo/domain/history";
import {
  makePrivateDirectory,
  makePrivateFile,
  replaceFile,
  syncFile,
} from "@todo/private-files";
import { Schema } from "effect";
import { redactHistory } from "../append/redact-history.ts";
import { migrate } from "../migrations/migrate.ts";
import { writeJson } from "../snapshots/files.ts";
import { journalPath } from "../snapshots/journal.ts";
import { verifySnapshot } from "../snapshots/verify.ts";
import { publishOwnerSnapshot } from "../sqlite/owner-snapshot.ts";
import { configure, requireWal } from "../sqlite/pragmas.ts";
import { copyStagedSnapshot } from "../sqlite/snapshot.ts";
import {
  copyManagedAttachments,
  createAttachmentCollector,
  markActiveTargetAttachments,
  relocateEventAttachments,
} from "./attachments.ts";
import { buildMigrationReceipt } from "./receipt.ts";
import { createWriteLease, rebuildProjectionsFromOpLog } from "./replay.ts";
import {
  parseSourcePurgedJson,
  registerGuards,
  validateAndReadSourceData,
} from "./source-read.ts";
import { type StagedSourceHandle, stageSourceCopy } from "./stage-db.ts";
import {
  assertTargetEmpty,
  createStagingArea,
  sha256File,
  validateMigrationPaths,
} from "./staging.ts";
import {
  type MigrateOptions,
  type MigrationReceipt,
  MigrationRefusal,
} from "./types.ts";
import { verifyMigration } from "./verify.ts";

export { verifyMigratedStore } from "./verify-store.ts";

const decodeTask = Schema.decodeUnknownSync(Task);

function unlinks(path: string) {
  rmSync(path, { recursive: true, force: true });
}

export function migrateLegacyStore(options: MigrateOptions): MigrationReceipt {
  const dryRun = options.dryRun ?? false;
  const allowMissingAttachments = options.allowMissingAttachments ?? false;
  const now = options.now ?? Date.now;
  const generatedAt = new Date(now()).toISOString();

  const paths = validateMigrationPaths({
    sourcePath: options.sourcePath,
    targetPath: options.targetPath,
    sourceAttachmentsDir: options.sourceAttachmentsDir,
    targetAttachmentsDir: options.targetAttachmentsDir,
    requireEmptyTarget: true,
  });

  const emptyState = dryRun
    ? undefined
    : assertTargetEmpty(paths.targetPath, paths.targetAttachmentsDir);

  const stageArea = createStagingArea(paths.targetPath, dryRun, emptyState);
  const rollbackPaths: string[] = [];
  const createdDirs: string[] = [];
  if (!dryRun && emptyState && !emptyState.targetDirExisted) {
    createdDirs.push(dirname(paths.targetPath));
  }

  let sourceHandle: StagedSourceHandle | undefined;
  let writer: Database | undefined;
  let targetReadonly: Database | undefined;

  try {
    sourceHandle = stageSourceCopy(
      paths.sourcePath,
      stageArea.stageDir,
      options.hooks,
    );
    const { sourceDb } = sourceHandle;

    const journalIds = parseSourcePurgedJson(sourceHandle.sourcePurgedJsonPath);
    const src = validateAndReadSourceData(sourceDb);
    const allPurgedSet = new Set<TaskId>([...src.opPurgedIds, ...journalIds]);

    const stagedTargetPath = join(stageArea.stageDir, "target.db");
    let allowDomain = false;
    let allowPurge = false;

    writer = new Database(stagedTargetPath, {
      create: true,
      readwrite: true,
      strict: true,
    });
    configure(writer, "writer");
    requireWal(writer, true);
    registerGuards(
      writer,
      () => allowDomain,
      () => allowPurge,
    );

    migrate(writer, 0);

    const attachmentCollector = createAttachmentCollector();
    const healedFromJournal: TaskId[] = [];

    allowDomain = true;
    try {
      writer.exec("BEGIN IMMEDIATE");
      try {
        const insProfile = writer.prepare(
          "INSERT INTO profiles(id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
        );
        for (const p of src.profiles) {
          insProfile.run(p.id, p.name, p.created_at, p.updated_at);
        }
        insProfile.finalize();

        const insOwner = writer.prepare(
          "INSERT INTO owner(singleton, passphrase_hash) VALUES (?, ?)",
        );
        for (const o of src.owners) {
          insOwner.run(o.singleton, o.passphrase_hash);
        }
        insOwner.finalize();

        const insCred = writer.prepare(
          `INSERT INTO credentials(id, kind, secret_hash, name, profile, scope, created_at, expires_at, revoked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const c of src.tokens) {
          insCred.run(
            c.id,
            c.kind,
            c.secret_hash,
            c.name,
            c.profile,
            c.scope,
            c.created_at,
            c.expires_at,
            c.revoked_at,
          );
        }
        insCred.finalize();

        writer
          .prepare(
            "UPDATE store_state SET generation = 1, public_generation = ? WHERE singleton = 1",
          )
          .run(src.publicGeneration);

        const insOp = writer.prepare(
          `INSERT INTO op_log(seq, actor, actor_kind, actor_label, profile, entity_version, event, from_version, to_version, outcome, reason)
           VALUES (?, ?, 'unknown', NULL, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const row of src.opRows) {
          const parsed = JSON.parse(row.event) as Record<string, unknown>;
          const kind = parsed.kind;
          const eventValue =
            row.outcome === "committed" &&
            typeof kind === "string" &&
            kind !== "AuthChanged" &&
            kind !== "ProfileDeleted" &&
            kind !== "ReminderFired" &&
            kind !== "DatabaseRestored"
              ? relocateEventAttachments(
                  parsed as unknown as Event | TaskHistoryRedacted,
                  paths.sourceAttachmentsDir,
                  paths.targetAttachmentsDir,
                  attachmentCollector,
                )
              : parsed;
          insOp.run(
            row.seq,
            row.actor,
            row.profile,
            row.entity_version,
            JSON.stringify(eventValue),
            row.from_version,
            row.to_version,
            row.outcome,
            row.reason,
          );
        }
        insOp.finalize();

        const maxOpSeq = src.opRows[src.opRows.length - 1]?.seq ?? 0;
        const targetSqliteSeq = Math.max(src.sqliteSeq, maxOpSeq);
        if (targetSqliteSeq > 0) {
          const updated = writer
            .prepare(
              "UPDATE sqlite_sequence SET seq = max(seq, ?) WHERE name = 'op_log'",
            )
            .run(targetSqliteSeq);
          if (updated.changes === 0) {
            writer
              .prepare(
                "INSERT INTO sqlite_sequence(name, seq) VALUES ('op_log', ?)",
              )
              .run(targetSqliteSeq);
          }
        }

        const insPurged = writer.prepare(
          "INSERT INTO purged_tasks(id) VALUES (?) ON CONFLICT DO NOTHING",
        );
        for (const id of [...allPurgedSet].sort()) {
          insPurged.run(id);
        }
        insPurged.finalize();

        rebuildProjectionsFromOpLog(writer);

        if (allPurgedSet.size > 0) {
          const lease = createWriteLease(writer);
          const hasLiveTask = writer.prepare(
            "SELECT 1 FROM tasks WHERE id = ? LIMIT 1",
          );
          const hasUnredactedHistory = writer.prepare(
            `SELECT 1 FROM task_history th
             JOIN op_log o ON o.seq = th.seq
             WHERE th.task_id = ?
               AND (
                 json_extract(o.event, '$.kind') <> 'TaskHistoryRedacted'
                 OR EXISTS (
                   SELECT 1 FROM json_each(o.event, '$.replay.tasks') t
                   WHERE json_extract(t.value, '$.before.id') = ?
                      OR json_extract(t.value, '$.after.id') = ?
                 )
               )
             LIMIT 1`,
          );
          const hasUnredactedPurge = writer.prepare(
            `SELECT 1 FROM op_log
             WHERE json_extract(event, '$.kind') = 'TaskPurged'
               AND json_extract(event, '$.task_id') = ?
             LIMIT 1`,
          );
          allowPurge = true;
          try {
            for (const id of [...allPurgedSet].sort()) {
              const needsHeal =
                Boolean(hasLiveTask.get(id)) ||
                Boolean(hasUnredactedHistory.get(id, id, id)) ||
                Boolean(hasUnredactedPurge.get(id));
              if (needsHeal && redactHistory(lease, id)) {
                healedFromJournal.push(id);
              }
            }
          } finally {
            allowPurge = false;
            hasLiveTask.finalize();
            hasUnredactedHistory.finalize();
            hasUnredactedPurge.finalize();
          }
        }

        writer.exec("COMMIT");
      } catch (error) {
        if (writer.inTransaction) writer.exec("ROLLBACK");
        throw error;
      }
    } finally {
      allowDomain = false;
    }

    writer.exec("PRAGMA wal_checkpoint(TRUNCATE);");

    if (options.hooks?.afterStageBuilt) {
      writer.close(true);
      writer = undefined;
      options.hooks.afterStageBuilt(stagedTargetPath);
      writer = new Database(stagedTargetPath, {
        readwrite: true,
        strict: true,
      });
      configure(writer, "writer");
      requireWal(writer, true);
      registerGuards(
        writer,
        () => false,
        () => false,
      );
    }

    // Mark references on final retained `tasks` rows as active = true.
    for (const row of writer
      .query<{ payload: string }, []>("SELECT payload FROM tasks ORDER BY id")
      .all()) {
      const task = decodeTask(JSON.parse(row.payload));
      markActiveTargetAttachments(
        task,
        paths.targetAttachmentsDir,
        attachmentCollector,
      );
    }

    const stagedAttachmentsDir = join(stageArea.stageDir, "attachments");
    const attResult = copyManagedAttachments({
      sourceAttachmentsDir: paths.sourceAttachmentsDir,
      stagedAttachmentsDir,
      references: attachmentCollector.references,
      purgedTaskIds: allPurgedSet,
      c15CleanupPairs: src.c15CleanupPairs,
      allowMissingAttachments,
      dryRun,
    });

    const stagedSnapshotsDir = join(stageArea.stageDir, "snapshots");
    makePrivateDirectory(stagedSnapshotsDir);
    const sortedPurgedUnion = [...allPurgedSet].sort();
    writeJson(journalPath(stagedSnapshotsDir), sortedPurgedUnion);
    const journalDigest = sha256File(
      journalPath(stagedSnapshotsDir),
      "verification_failed",
    );

    const verification = verifyMigration({
      sourceDb,
      targetDb: writer,
      stageDir: stageArea.stageDir,
      sourceAttachmentRoot: paths.sourceAttachmentsDir,
      targetAttachmentRoot: paths.targetAttachmentsDir,
      targetAttachmentsOnDisk: dryRun
        ? join(stageArea.stageDir, "__dry_none__")
        : stagedAttachmentsDir,
      journalIds: sortedPurgedUnion,
      healedFromJournal,
    });

    const warnings = [...attResult.warnings];
    if (healedFromJournal.length > 0) {
      warnings.push(
        `Healed ${healedFromJournal.length} purged task(s) from purged.json during migration`,
      );
    }

    if (dryRun) {
      writer.close(true);
      writer = undefined;
      const stability = sourceHandle.verifySourceUnchanged();
      return buildMigrationReceipt({
        mode: "dry_run",
        generatedAt,
        paths,
        sourceHandle,
        stability,
        targetDigest: null,
        verification,
        purged: {
          dbCount: sortedPurgedUnion.length,
          journalCount: sortedPurgedUnion.length,
          healedFromJournal,
          journalSha256: journalDigest.sha256,
        },
        sessionsOmitted: src.sessionsOmitted,
        attachments: {
          items: attResult.items,
          copiedBytes: attResult.copiedBytes,
          missingActiveCount: attResult.missingActiveCount,
          missingHistoricalCount: attResult.missingHistoricalCount,
          orphanedSkippedCount: attResult.orphanedSkippedCount,
          unmanagedOrLinkCount: attachmentCollector.unmanagedOrLinkCount,
        },
        baselineSnapshot: null,
        warnings,
      });
    }

    // --- Atomic Publish Sequence (target.db rename is the final commit point) ---
    // 1. Publish managed attachments (only if any images copied)
    if (attResult.items.length > 0) {
      if (emptyState?.attachmentsDirExisted) {
        for (const entry of readdirSync(stagedAttachmentsDir)) {
          const dst = join(paths.targetAttachmentsDir, entry);
          replaceFile(join(stagedAttachmentsDir, entry), dst);
          rollbackPaths.push(dst);
        }
        syncFile(paths.targetAttachmentsDir);
      } else {
        const attParent = dirname(paths.targetAttachmentsDir);
        const missingParents: string[] = [];
        let probe = attParent;
        while (!existsSync(probe)) {
          missingParents.push(probe);
          const up = dirname(probe);
          if (up === probe) break;
          probe = up;
        }
        if (missingParents.length > 0) {
          makePrivateDirectory(attParent, { recursive: true });
          for (const dir of missingParents.reverse()) {
            if (!createdDirs.includes(dir)) createdDirs.push(dir);
          }
        }
        replaceFile(stagedAttachmentsDir, paths.targetAttachmentsDir);
        rollbackPaths.push(paths.targetAttachmentsDir);
        syncFile(attParent);
      }
    }

    // 2. Publish snapshots/purged.json and baseline "post-migration" snapshot
    const targetSnapshotsDir = join(dirname(paths.targetPath), "snapshots");
    if (!emptyState?.snapshotsDirExisted) {
      makePrivateDirectory(targetSnapshotsDir);
      createdDirs.push(targetSnapshotsDir);
    }
    const targetJournal = journalPath(targetSnapshotsDir);
    replaceFile(journalPath(stagedSnapshotsDir), targetJournal);
    rollbackPaths.push(targetJournal);
    syncFile(targetSnapshotsDir);

    const baselineManifest = publishOwnerSnapshot({
      databasePath: paths.targetPath,
      reason: "post-migration",
      now,
      copy: (destination) => copyStagedSnapshot(stagedTargetPath, destination),
    });
    rollbackPaths.push(baselineManifest.path);
    rollbackPaths.push(baselineManifest.path.replace(/\.sqlite$/u, ".json"));
    verifySnapshot(baselineManifest);

    // 3. Flush & close staged writer cleanly before atomic target.db commit
    const finalCkpt = writer
      .query<{ busy: number; log: number; checkpointed: number }, []>(
        "PRAGMA wal_checkpoint(TRUNCATE);",
      )
      .get();
    writer.close(true);
    writer = undefined;
    const leftoverWal = lstatSync(`${stagedTargetPath}-wal`, {
      throwIfNoEntry: false,
    });
    if (
      finalCkpt?.busy !== 0 ||
      finalCkpt?.log !== 0 ||
      (leftoverWal !== undefined && leftoverWal.size > 0)
    ) {
      throw new MigrationRefusal(
        "verification_failed",
        "Staged target database retained uncheckpointed WAL frames after close",
        1,
      );
    }
    rmSync(`${stagedTargetPath}-wal`, { force: true });
    rmSync(`${stagedTargetPath}-shm`, { force: true });
    makePrivateFile(stagedTargetPath);
    syncFile(stagedTargetPath);
    const stagedTargetDigest = sha256File(
      stagedTargetPath,
      "verification_failed",
    );

    options.hooks?.beforePublishTargetDb?.();
    sourceHandle.verifySourceUnchanged();

    // 4. COMMIT POINT: publish target.db atomically
    replaceFile(stagedTargetPath, paths.targetPath);
    rollbackPaths.push(paths.targetPath);
    syncFile(dirname(paths.targetPath));

    const finalTargetDigest = sha256File(
      paths.targetPath,
      "verification_failed",
    );
    if (
      finalTargetDigest.sha256 !== stagedTargetDigest.sha256 ||
      finalTargetDigest.bytes !== stagedTargetDigest.bytes
    ) {
      throw new MigrationRefusal(
        "verification_failed",
        "Published target.db checksum changed after rename",
        1,
      );
    }
    const stability = sourceHandle.verifySourceUnchanged();
    // The stage holds the source copy: Windows cannot delete a file that is still open.
    sourceHandle.close();
    stageArea.cleanup();

    return buildMigrationReceipt({
      mode: "migrate",
      generatedAt,
      paths,
      sourceHandle,
      stability,
      targetDigest: finalTargetDigest,
      verification,
      purged: {
        dbCount: sortedPurgedUnion.length,
        journalCount: sortedPurgedUnion.length,
        healedFromJournal,
        journalSha256: journalDigest.sha256,
      },
      sessionsOmitted: src.sessionsOmitted,
      attachments: {
        items: attResult.items,
        copiedBytes: attResult.copiedBytes,
        missingActiveCount: attResult.missingActiveCount,
        missingHistoricalCount: attResult.missingHistoricalCount,
        orphanedSkippedCount: attResult.orphanedSkippedCount,
        unmanagedOrLinkCount: attachmentCollector.unmanagedOrLinkCount,
      },
      baselineSnapshot: {
        id: baselineManifest.id,
        reason: baselineManifest.reason,
        schema_version: baselineManifest.schema_version,
        seq: baselineManifest.seq,
        size: baselineManifest.size,
        sha256: baselineManifest.sha256,
        path: baselineManifest.path,
      },
      warnings,
    });
  } catch (error) {
    writer?.close(true);
    writer = undefined;
    targetReadonly?.close(true);
    targetReadonly = undefined;
    if (!dryRun) {
      for (const path of [...rollbackPaths].reverse()) {
        unlinks(path);
      }
    }
    sourceHandle?.close();
    stageArea.cleanup();
    if (!dryRun) {
      for (const dir of [...createdDirs].reverse()) {
        try {
          if (existsSync(dir) && readdirSync(dir).length === 0) {
            rmdirSync(dir);
          }
        } catch {
          // Leave non-empty parent untouched on rollback.
        }
      }
    }
    throw error;
  } finally {
    writer?.close(true);
    targetReadonly?.close(true);
    sourceHandle?.close();
    stageArea.cleanup();
  }
}

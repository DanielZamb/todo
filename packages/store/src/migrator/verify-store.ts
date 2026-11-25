import { Database } from "bun:sqlite";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { SnapshotManifest, Task, type TaskId } from "@todo/domain";
import type { Event, TaskHistoryRedacted } from "@todo/domain/history";
import { Schema } from "effect";
import { hexKey } from "../attachments/purge-cleanup.ts";
import { manifestName } from "../snapshots/files.ts";
import { inspectJournal, journalPath } from "../snapshots/journal.ts";
import { verifySnapshot } from "../snapshots/verify.ts";
import { privateFile, privatePath } from "../sqlite/paths.ts";
import {
  copyManagedAttachments,
  createAttachmentCollector,
  relocateEventAttachments,
  relocateTaskAttachments,
} from "./attachments.ts";
import { referencesTaskId } from "./history-oracle.ts";
import { buildMigrationReceipt } from "./receipt.ts";
import {
  parseSourcePurgedJson,
  validateAndReadSourceData,
} from "./source-read.ts";
import {
  type StagedSourceHandle,
  stageReadOnlyDbCopy,
  stageSourceCopy,
} from "./stage-db.ts";
import {
  createStagingArea,
  sha256File,
  validateMigrationPaths,
} from "./staging.ts";
import {
  type MigrationReceipt,
  MigrationRefusal,
  type VerifyOptions,
} from "./types.ts";
import { verifyMigration } from "./verify.ts";

const decodeTask = Schema.decodeUnknownSync(Task);
const decodeManifest = Schema.decodeUnknownSync(SnapshotManifest);

export function verifyMigratedStore(options: VerifyOptions): MigrationReceipt {
  const allowMissingAttachments = options.allowMissingAttachments ?? false;
  const now = options.now ?? Date.now;
  const generatedAt = new Date(now()).toISOString();

  const paths = validateMigrationPaths({
    sourcePath: options.sourcePath,
    targetPath: options.targetPath,
    sourceAttachmentsDir: options.sourceAttachmentsDir,
    targetAttachmentsDir: options.targetAttachmentsDir,
    requireEmptyTarget: false,
  });

  const stageArea = createStagingArea(paths.targetPath, true);
  let sourceHandle: StagedSourceHandle | undefined;
  let targetDb: Database | undefined;

  try {
    sourceHandle = stageSourceCopy(
      paths.sourcePath,
      stageArea.stageDir,
      options.hooks,
    );
    const { sourceDb } = sourceHandle;
    const src = validateAndReadSourceData(sourceDb);
    const sourceJournalIds = parseSourcePurgedJson(
      sourceHandle.sourcePurgedJsonPath,
    );

    const targetDir = dirname(paths.targetPath);
    const targetSnapshotsDir = join(targetDir, "snapshots");
    const journal = inspectJournal(targetSnapshotsDir);
    if (journal.kind === "damaged") {
      throw new MigrationRefusal(
        "verification_failed",
        `Target purged.json is damaged: ${journalPath(targetSnapshotsDir)}`,
        1,
      );
    }
    const targetJournalFile = journalPath(targetSnapshotsDir);
    const targetJournalStat = lstatSync(targetJournalFile, {
      throwIfNoEntry: false,
    });
    const journalDigest = targetJournalStat?.isFile()
      ? sha256File(targetJournalFile, "verification_failed")
      : null;

    const targetDigest = sha256File(paths.targetPath, "verification_failed");
    const stagedVerifyTargetPath = stageReadOnlyDbCopy(
      paths.targetPath,
      stageArea.stageDir,
      "verify-target.db",
    );
    targetDb = new Database(stagedVerifyTargetPath, {
      readonly: true,
      strict: true,
    });
    targetDb.exec("PRAGMA query_only = 1; PRAGMA foreign_keys = ON;");

    const targetPurgedRows = targetDb
      .query<{ id: TaskId }, []>("SELECT id FROM purged_tasks ORDER BY id")
      .all()
      .map((r) => r.id);
    const expectedPurged = [
      ...new Set([...src.opPurgedIds, ...sourceJournalIds]),
    ].sort();
    if (JSON.stringify(journal.ids) !== JSON.stringify(expectedPurged)) {
      throw new MigrationRefusal(
        "verification_failed",
        "Target snapshots/purged.json mismatches expected purged task IDs",
        1,
      );
    }
    if (JSON.stringify(targetPurgedRows) !== JSON.stringify(expectedPurged)) {
      throw new MigrationRefusal(
        "verification_failed",
        "Target purged_tasks mismatches expected purged task IDs",
        1,
      );
    }

    // Any purged task still in c15.tasks or referenced unredacted in c15.op_log
    // was healed during migration.
    const sourceTaskSet = new Set(
      sourceDb
        .query<{ id: string }, []>("SELECT id FROM tasks")
        .all()
        .map((r) => r.id),
    );
    const expectedPurgedSet = new Set<string>(expectedPurged);
    const sourceUnredactedIds = new Set<string>();
    for (const row of sourceDb
      .query<{ event: string }, []>("SELECT event FROM op_log")
      .all()) {
      const parsed = JSON.parse(row.event) as {
        kind?: string;
        replay?: {
          tasks?: Array<{
            before?: { id?: string } | null;
            after?: { id?: string } | null;
          }>;
        };
      };
      if (parsed.kind !== "TaskHistoryRedacted") {
        for (const id of expectedPurged) {
          if (referencesTaskId(parsed, id)) {
            sourceUnredactedIds.add(id);
          }
        }
      } else {
        for (const change of parsed.replay?.tasks ?? []) {
          for (const candidate of [change.before?.id, change.after?.id]) {
            if (
              typeof candidate === "string" &&
              expectedPurgedSet.has(candidate)
            ) {
              sourceUnredactedIds.add(candidate);
            }
          }
        }
      }
    }
    const healedFromJournal = expectedPurged.filter(
      (id) => sourceTaskSet.has(id) || sourceUnredactedIds.has(id),
    );

    const verification = verifyMigration({
      sourceDb,
      targetDb,
      stageDir: stageArea.stageDir,
      sourceAttachmentRoot: paths.sourceAttachmentsDir,
      targetAttachmentRoot: paths.targetAttachmentsDir,
      targetAttachmentsOnDisk: paths.targetAttachmentsDir,
      journalIds: expectedPurged,
      healedFromJournal,
    });

    // Verify all managed attachments present & SHA-256 identical to source.
    const attachmentCollector = createAttachmentCollector();
    const targetPrefix = `${resolve(paths.targetAttachmentsDir)}${sep}`;
    for (const row of targetDb
      .query<{ payload: string }, []>("SELECT payload FROM tasks ORDER BY id")
      .all()) {
      const task = decodeTask(JSON.parse(row.payload));
      for (const att of task.attachments ?? []) {
        if (att.kind !== "image") {
          attachmentCollector.unmanagedOrLinkCount++;
          continue;
        }
        relocateTaskAttachments(
          {
            ...task,
            attachments: [
              att.path.startsWith(targetPrefix)
                ? {
                    ...att,
                    path: join(
                      resolve(paths.sourceAttachmentsDir),
                      att.path.slice(targetPrefix.length),
                    ),
                  }
                : att,
            ],
          },
          paths.sourceAttachmentsDir,
          paths.targetAttachmentsDir,
          attachmentCollector,
          true,
        );
      }
    }
    for (const row of sourceDb
      .query<{ outcome: string; event: string }, []>(
        "SELECT outcome, event FROM op_log ORDER BY seq",
      )
      .all()) {
      if (row.outcome !== "committed") continue;
      const parsed = JSON.parse(row.event) as Record<string, unknown>;
      const kind = parsed.kind;
      if (
        typeof kind === "string" &&
        kind !== "AuthChanged" &&
        kind !== "ProfileDeleted" &&
        kind !== "ReminderFired" &&
        kind !== "DatabaseRestored"
      ) {
        relocateEventAttachments(
          parsed as unknown as Event | TaskHistoryRedacted,
          paths.sourceAttachmentsDir,
          paths.targetAttachmentsDir,
          attachmentCollector,
        );
      }
    }

    const attCheck = copyManagedAttachments({
      sourceAttachmentsDir: paths.sourceAttachmentsDir,
      stagedAttachmentsDir: join(stageArea.stageDir, "__verify_unused__"),
      references: attachmentCollector.references,
      purgedTaskIds: new Set(expectedPurged),
      c15CleanupPairs: src.c15CleanupPairs,
      allowMissingAttachments,
      dryRun: true,
    });
    for (const item of attCheck.items) {
      const targetAttFile = join(
        paths.targetAttachmentsDir,
        item.profile_segment,
        hexKey(item.task_id),
        `${hexKey(item.attachment_id)}.${item.ext}`,
      );
      const dstDigest = sha256File(targetAttFile, "verification_failed");
      if (
        dstDigest.sha256 !== item.source_sha256 ||
        dstDigest.bytes !== item.bytes
      ) {
        throw new MigrationRefusal(
          "verification_failed",
          `Target attachment checksum mismatch at ${targetAttFile}`,
          1,
        );
      }
    }

    // Check baseline snapshot if present on disk
    let baselineSummary: MigrationReceipt["baseline_snapshot"] = null;
    const snapshotsStat = lstatSync(targetSnapshotsDir, {
      throwIfNoEntry: false,
    });
    if (snapshotsStat) {
      if (!snapshotsStat.isDirectory()) {
        throw new MigrationRefusal(
          "verification_failed",
          `Target snapshots directory is not a regular directory: ${targetSnapshotsDir}`,
          1,
        );
      }
      privatePath(join(targetSnapshotsDir, "probe"));
      for (const name of readdirSync(targetSnapshotsDir)) {
        if (!manifestName.test(name)) continue;
        const manifestPath = join(targetSnapshotsDir, name);
        if (!privateFile(manifestPath)) {
          throw new MigrationRefusal(
            "verification_failed",
            `Target snapshot manifest disappeared: ${manifestPath}`,
            1,
          );
        }
        let manifest: SnapshotManifest;
        try {
          manifest = decodeManifest(
            JSON.parse(readFileSync(manifestPath, "utf8")),
          );
        } catch (cause) {
          throw new MigrationRefusal(
            "verification_failed",
            `Invalid target snapshot manifest ${name}: ${cause instanceof Error ? cause.message : String(cause)}`,
            1,
          );
        }
        if (name !== `${manifest.id}.json`) {
          throw new MigrationRefusal(
            "verification_failed",
            `Target snapshot manifest ID does not match file name: ${name}`,
            1,
          );
        }
        if (manifest.reason === "post-migration") {
          const sqlitePath = privatePath(
            join(targetSnapshotsDir, `${manifest.id}.sqlite`),
          );
          if (!privateFile(sqlitePath)) {
            throw new MigrationRefusal(
              "verification_failed",
              `Baseline snapshot file is missing: ${sqlitePath}`,
              1,
            );
          }
          verifySnapshot({ ...manifest, path: sqlitePath });
          baselineSummary = {
            id: manifest.id,
            reason: manifest.reason,
            schema_version: manifest.schema_version,
            seq: manifest.seq,
            size: manifest.size,
            sha256: manifest.sha256,
            path: sqlitePath,
          };
          break;
        }
      }
    }

    const stability = sourceHandle.verifySourceUnchanged();
    return buildMigrationReceipt({
      mode: "verify_only",
      generatedAt,
      paths,
      sourceHandle,
      stability,
      targetDigest,
      verification,
      purged: {
        dbCount: targetPurgedRows.length,
        journalCount: journal.ids.length,
        healedFromJournal,
        journalSha256: journalDigest?.sha256 ?? null,
      },
      sessionsOmitted: src.sessionsOmitted,
      attachments: {
        items: attCheck.items,
        copiedBytes: attCheck.copiedBytes,
        missingActiveCount: attCheck.missingActiveCount,
        missingHistoricalCount: attCheck.missingHistoricalCount,
        orphanedSkippedCount: attCheck.orphanedSkippedCount,
        unmanagedOrLinkCount: attachmentCollector.unmanagedOrLinkCount,
      },
      baselineSnapshot: baselineSummary,
      warnings: attCheck.warnings,
    });
  } finally {
    targetDb?.close(true);
    sourceHandle?.close();
    stageArea.cleanup();
  }
}

import type { TaskId } from "@todo/domain";
import { currentVersion } from "../migrations/migrate.ts";
import type { StagedSourceHandle } from "./stage-db.ts";
import type { ResolvedPaths } from "./staging.ts";
import type { AttachmentCopyReceipt, MigrationReceipt } from "./types.ts";
import type { VerificationSummary } from "./verify.ts";

export function buildMigrationReceipt(input: {
  readonly mode: MigrationReceipt["mode"];
  readonly generatedAt: string;
  readonly paths: ResolvedPaths;
  readonly sourceHandle: Pick<
    StagedSourceHandle,
    "preDbSha256" | "preWalSha256" | "prePurgedJsonSha256"
  >;
  readonly stability: ReturnType<StagedSourceHandle["verifySourceUnchanged"]>;
  readonly targetDigest: {
    readonly sha256: string;
    readonly bytes: number;
  } | null;
  readonly verification: VerificationSummary;
  readonly purged: {
    readonly dbCount: number;
    readonly journalCount: number;
    readonly healedFromJournal: readonly TaskId[];
    readonly journalSha256: string | null;
  };
  readonly sessionsOmitted: number;
  readonly attachments: {
    readonly items: readonly AttachmentCopyReceipt[];
    readonly copiedBytes: number;
    readonly missingActiveCount: number;
    readonly missingHistoricalCount: number;
    readonly orphanedSkippedCount: number;
    readonly unmanagedOrLinkCount: number;
  };
  readonly baselineSnapshot: MigrationReceipt["baseline_snapshot"];
  readonly warnings: readonly string[];
}): MigrationReceipt {
  const {
    mode,
    generatedAt,
    paths,
    sourceHandle,
    stability,
    targetDigest,
    verification,
    purged,
    sessionsOmitted,
    attachments,
    baselineSnapshot,
    warnings,
  } = input;

  return {
    mode,
    generated_at: generatedAt,
    source: {
      path: paths.sourcePath,
      attachments_dir: paths.sourceAttachmentsDir,
      schema_version: 7,
      application_id: 0,
      db_pre_sha256: sourceHandle.preDbSha256,
      db_post_sha256: stability.dbPostSha256,
      wal_pre_sha256: sourceHandle.preWalSha256,
      wal_post_sha256: stability.walPostSha256,
      purged_json_pre_sha256: sourceHandle.prePurgedJsonSha256,
      purged_json_post_sha256: stability.purgedJsonPostSha256,
      unchanged: true,
    },
    target: {
      path: paths.targetPath,
      attachments_dir: paths.targetAttachmentsDir,
      schema_version: currentVersion,
      application_id: 0x544f444f,
      sha256: targetDigest?.sha256 ?? null,
      bytes: targetDigest?.bytes ?? null,
      public_generation: verification.publicGeneration,
      generation: 1,
    },
    op_log: {
      total: verification.opStats.total,
      committed: verification.opStats.committed,
      rejected: verification.opStats.rejected,
      min_seq: verification.opStats.minSeq,
      max_seq: verification.opStats.maxSeq,
      sqlite_sequence: verification.sqliteSequence,
      actor_kind_backfill: "unknown",
      canonical_sha256: verification.opStats.canonicalSha256,
      counts_by_kind: verification.opStats.countsByKind,
    },
    profiles: verification.profiles,
    projections: {
      tasks_total: verification.projections.tasksTotal,
      tasks_live: verification.projections.tasksLive,
      tasks_deleted: verification.projections.tasksDeleted,
      projects: verification.projections.projects,
      tags: verification.projections.tags,
      series: verification.projections.series,
      task_dependencies: verification.projections.taskDependencies,
      task_history_keys: verification.projections.taskHistoryKeys,
      attachment_cleanup_rows: 0,
    },
    purged: {
      db_count: purged.dbCount,
      journal_count: purged.journalCount,
      healed_from_journal: purged.healedFromJournal,
      journal_sha256: purged.journalSha256,
    },
    auth: {
      has_owner: verification.hasOwner,
      tokens_migrated: verification.tokensMigrated,
      sessions_omitted: sessionsOmitted,
    },
    attachments: {
      copied_count: attachments.items.length,
      copied_bytes: attachments.copiedBytes,
      missing_active_count: attachments.missingActiveCount,
      missing_historical_count: attachments.missingHistoricalCount,
      orphaned_skipped_count: attachments.orphanedSkippedCount,
      unmanaged_or_link_preserved: attachments.unmanagedOrLinkCount,
      items: attachments.items,
    },
    baseline_snapshot: baselineSnapshot,
    warnings,
    verified: {
      source_integrity: true,
      three_way_rebuild_match: true,
      task_history_match: true,
      purge_redaction_complete: true,
      pending_migration_none: true,
    },
  };
}

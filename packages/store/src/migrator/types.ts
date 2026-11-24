import type { ProfileId, TaskId } from "@todo/domain";

export type MigrationRefusalCode =
  | "invalid_args"
  | "source_not_found"
  | "source_invalid"
  | "source_modified_concurrently"
  | "target_not_empty"
  | "missing_attachment"
  | "verification_failed";

export class MigrationRefusal extends Error {
  readonly code: MigrationRefusalCode;
  readonly exitCode: 1 | 2;

  constructor(
    code: MigrationRefusalCode,
    message: string,
    exitCode: 1 | 2 = code === "missing_attachment" ||
    code === "verification_failed"
      ? 1
      : 2,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "MigrationRefusal";
    this.code = code;
    this.exitCode = exitCode;
  }
}

export interface MigrateHooks {
  /** Called right after copying source bytes to staging, before stability re-hash. */
  readonly afterSourceCopy?: () => void;
  /** Called inside staging after target DB is built, before verification/publish. */
  readonly afterStageBuilt?: (stagedTargetPath: string) => void;
  /** Called right before the final atomic rename of target.db into place. */
  readonly beforePublishTargetDb?: () => void;
}

export interface MigrateOptions {
  readonly sourcePath: string;
  readonly targetPath: string;
  readonly sourceAttachmentsDir?: string | undefined;
  readonly targetAttachmentsDir?: string | undefined;
  readonly dryRun?: boolean | undefined;
  readonly allowMissingAttachments?: boolean | undefined;
  readonly now?: (() => number) | undefined;
  readonly hooks?: MigrateHooks | undefined;
}

export interface VerifyOptions {
  readonly sourcePath: string;
  readonly targetPath: string;
  readonly sourceAttachmentsDir?: string | undefined;
  readonly targetAttachmentsDir?: string | undefined;
  readonly allowMissingAttachments?: boolean | undefined;
  readonly now?: (() => number) | undefined;
  readonly hooks?: Pick<MigrateHooks, "afterSourceCopy"> | undefined;
}

export interface FileDigest {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface AttachmentCopyReceipt {
  readonly profile_id: ProfileId;
  readonly profile_segment: string;
  readonly task_id: TaskId;
  readonly attachment_id: string;
  readonly ext: string;
  readonly bytes: number;
  readonly source_sha256: string;
  readonly target_sha256: string;
  readonly active: boolean;
}

export interface MigrationReceipt {
  readonly mode: "migrate" | "dry_run" | "verify_only";
  readonly generated_at: string;
  readonly source: {
    readonly path: string;
    readonly attachments_dir: string;
    readonly schema_version: number;
    readonly application_id: number;
    readonly db_pre_sha256: string;
    readonly db_post_sha256: string;
    readonly wal_pre_sha256: string | null;
    readonly wal_post_sha256: string | null;
    readonly purged_json_pre_sha256: string | null;
    readonly purged_json_post_sha256: string | null;
    readonly unchanged: boolean;
  };
  readonly target: {
    readonly path: string;
    readonly attachments_dir: string;
    readonly schema_version: 10;
    readonly application_id: number;
    readonly sha256: string | null;
    readonly bytes: number | null;
    readonly public_generation: string;
    readonly generation: number;
  };
  readonly op_log: {
    readonly total: number;
    readonly committed: number;
    readonly rejected: number;
    readonly min_seq: number | null;
    readonly max_seq: number | null;
    readonly sqlite_sequence: number;
    readonly actor_kind_backfill: "unknown";
    readonly canonical_sha256: string;
    readonly counts_by_kind: Readonly<Record<string, number>>;
  };
  readonly profiles: {
    readonly total: number;
    readonly live: number;
    readonly deleted: number;
  };
  readonly projections: {
    readonly tasks_total: number;
    readonly tasks_live: number;
    readonly tasks_deleted: number;
    readonly projects: number;
    readonly tags: number;
    readonly series: number;
    readonly task_dependencies: number;
    readonly task_history_keys: number;
    readonly attachment_cleanup_rows: 0;
  };
  readonly purged: {
    readonly db_count: number;
    readonly journal_count: number;
    readonly healed_from_journal: readonly TaskId[];
    readonly journal_sha256: string | null;
  };
  readonly auth: {
    readonly has_owner: boolean;
    readonly tokens_migrated: number;
    readonly sessions_omitted: number;
  };
  readonly attachments: {
    readonly copied_count: number;
    readonly copied_bytes: number;
    readonly missing_active_count: number;
    readonly missing_historical_count: number;
    readonly orphaned_skipped_count: number;
    readonly unmanaged_or_link_preserved: number;
    readonly items: readonly AttachmentCopyReceipt[];
  };
  readonly baseline_snapshot: {
    readonly id: string;
    readonly reason: string;
    readonly schema_version: number;
    readonly seq: number;
    readonly size: number;
    readonly sha256: string;
    readonly path: string;
  } | null;
  readonly warnings: readonly string[];
  readonly verified: {
    readonly source_integrity: true;
    readonly three_way_rebuild_match: true;
    readonly task_history_match: true;
    readonly purge_redaction_complete: true;
    readonly pending_migration_none: true;
  };
}

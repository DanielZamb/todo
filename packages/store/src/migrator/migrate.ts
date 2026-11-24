import { Database } from "bun:sqlite";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { Profile, type ProfileId, Task, TaskId } from "@todo/domain";
import type { Event, TaskHistoryRedacted } from "@todo/domain/history";
import { Schema } from "effect";
import { redactHistory } from "../append/redact-history.ts";
import { hexKey } from "../attachments/purge-cleanup.ts";
import { currentVersion, migrate } from "../migrations/migrate.ts";
import { writeJson } from "../snapshots/files.ts";
import { inspectJournal, journalPath } from "../snapshots/journal.ts";
import { verifySnapshot } from "../snapshots/verify.ts";
import { publishOwnerSnapshot, syncFile } from "../sqlite/owner-snapshot.ts";
import { configure, requireWal } from "../sqlite/pragmas.ts";
import { copyStagedSnapshot } from "../sqlite/snapshot.ts";
import {
  copyManagedAttachments,
  createAttachmentCollector,
  markActiveTargetAttachments,
  relocateEventAttachments,
  relocateTaskAttachments,
} from "./attachments.ts";
import { createWriteLease, rebuildProjectionsFromOpLog } from "./replay.ts";
import {
  assertTargetEmpty,
  createStagingArea,
  sha256File,
  stageSourceCopy,
  validateMigrationPaths,
} from "./staging.ts";
import {
  type MigrateOptions,
  type MigrationReceipt,
  MigrationRefusal,
  type VerifyOptions,
} from "./types.ts";
import { referencesTaskId, verifyMigration } from "./verify.ts";

const decodeProfile = Schema.decodeUnknownSync(Profile);
const decodeTask = Schema.decodeUnknownSync(Task);
const decodeTaskIds = Schema.decodeUnknownSync(Schema.Array(TaskId));
const hexHash64 = /^[0-9a-f]{64}$/u;

interface SourceOpRow {
  readonly seq: number;
  readonly actor: string;
  readonly profile: ProfileId | null;
  readonly entity_version: number;
  readonly event: string;
  readonly from_version: number | null;
  readonly to_version: number | null;
  readonly outcome: "committed" | "rejected";
  readonly reason: string | null;
}

interface SourceOwnerRow {
  readonly singleton: number;
  readonly passphrase_hash: string;
}

interface SourceCredentialRow {
  readonly id: string;
  readonly kind: string;
  readonly secret_hash: string;
  readonly name: string | null;
  readonly profile: string | null;
  readonly scope: string;
  readonly created_at: string;
  readonly expires_at: string;
  readonly revoked_at: string | null;
}

function registerGuards(
  db: Database,
  allowDomain: () => boolean,
  allowPurge: () => boolean,
) {
  if (!("function" in db) || typeof db.function !== "function") {
    throw new Error("Bun SQLite cannot register SQLite write guards");
  }
  db.function("domain_write_allowed", () => Number(allowDomain()));
  db.function("purge_history_allowed", () => Number(allowPurge()));
}

function parseSourcePurgedJson(path: string): readonly TaskId[] {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return [];
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new MigrationRefusal(
      "source_invalid",
      `Source purged.json must be a regular non-symlink file: ${path}`,
      2,
    );
  }
  try {
    const raw = readFileSync(path, "utf8");
    return decodeTaskIds(JSON.parse(raw));
  } catch (error) {
    throw new MigrationRefusal(
      "source_invalid",
      `Source purged.json is damaged or invalid: ${path}`,
      2,
      { cause: error },
    );
  }
}

function validateAndReadSourceData(sourceDb: Database) {
  const profiles = sourceDb
    .query("SELECT id, name, created_at, updated_at FROM profiles ORDER BY id")
    .all()
    .map((row) => decodeProfile(row));
  const profileSet = new Set<string>(profiles.map((p) => p.id));

  const deletions = sourceDb
    .query<{ profile: string; deleted_at: string }, []>(
      "SELECT profile, deleted_at FROM profile_deletions ORDER BY profile",
    )
    .all();

  const owners = sourceDb
    .query<SourceOwnerRow, []>(
      "SELECT singleton, passphrase_hash FROM owner ORDER BY singleton",
    )
    .all();
  if (owners.length > 1) {
    throw new MigrationRefusal(
      "source_invalid",
      `Expected at most 1 owner row, found ${owners.length}`,
      2,
    );
  }
  for (const owner of owners) {
    if (
      owner.singleton !== 1 ||
      typeof owner.passphrase_hash !== "string" ||
      !owner.passphrase_hash.startsWith("$argon2id$")
    ) {
      throw new MigrationRefusal(
        "source_invalid",
        "Source owner passphrase_hash does not match $argon2id$ requirement",
        2,
      );
    }
  }

  const credentials = sourceDb
    .query<SourceCredentialRow, []>(
      `SELECT id, kind, secret_hash, name, profile, scope, created_at, expires_at, revoked_at
       FROM credentials ORDER BY id`,
    )
    .all();
  const tokens: SourceCredentialRow[] = [];
  let sessionsOmitted = 0;
  const deletedSet = new Set(deletions.map((d) => d.profile));
  for (const row of credentials) {
    if (!hexHash64.test(row.secret_hash)) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source credential ${row.id} secret_hash is not 64 lowercase hex chars`,
        2,
      );
    }
    if (row.profile !== null && !profileSet.has(row.profile)) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source credential ${row.id} references unknown profile ${row.profile}`,
        2,
      );
    }
    if (row.kind === "session") {
      sessionsOmitted++;
      continue;
    }
    if (row.kind !== "token" || !row.name || row.name.length === 0) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source token ${row.id} has invalid kind or empty name`,
        2,
      );
    }
    if (
      row.profile !== null &&
      deletedSet.has(row.profile) &&
      row.revoked_at === null
    ) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source token ${row.id} for deleted profile ${row.profile} is unrevoked`,
        2,
      );
    }
    tokens.push(row);
  }

  const opRows = sourceDb
    .query<SourceOpRow, []>(
      `SELECT seq, actor, profile, entity_version, event, from_version, to_version, outcome, reason
       FROM op_log ORDER BY seq`,
    )
    .all();

  const committedDeleted = new Map<string, string>();
  const opPurgedIds = new Set<TaskId>();
  for (let i = 0; i < opRows.length; i++) {
    const row = opRows[i];
    if (!row) continue;
    if (row.outcome === "committed" && row.reason !== null) {
      throw new MigrationRefusal(
        "source_invalid",
        `Committed op_log seq=${row.seq} has non-null reason`,
        2,
      );
    }
    if (
      row.outcome === "rejected" &&
      (row.reason === null || row.reason.length === 0)
    ) {
      throw new MigrationRefusal(
        "source_invalid",
        `Rejected op_log seq=${row.seq} has missing/empty reason (violates rewrite STRICT check)`,
        2,
      );
    }
    const parsed = JSON.parse(row.event) as Record<string, unknown>;
    if (parsed.entity_version !== row.entity_version) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source op_log seq=${row.seq} entity_version column mismatch`,
        2,
      );
    }
    if (row.outcome === "committed") {
      if (parsed.kind === "ProfileDeleted" && row.profile !== null) {
        committedDeleted.set(row.profile, String(parsed.occurred_at));
      } else if (
        parsed.kind === "TaskPurged" &&
        typeof parsed.task_id === "string"
      ) {
        opPurgedIds.add(parsed.task_id as TaskId);
      } else if (
        parsed.kind === "TaskHistoryRedacted" &&
        parsed.original_kind === "TaskPurged" &&
        Array.isArray(parsed.task_ids)
      ) {
        for (const tid of parsed.task_ids) {
          if (typeof tid === "string") opPurgedIds.add(tid as TaskId);
        }
      } else if (parsed.kind === "TaskMovedOut") {
        const next = opRows[i + 1];
        const nextParsed = next
          ? (JSON.parse(next.event) as Record<string, unknown>)
          : null;
        const depTask = parsed.task as Record<string, unknown> | undefined;
        const arrTask = nextParsed?.task as Record<string, unknown> | undefined;
        if (
          !next ||
          next.seq !== row.seq + 1 ||
          next.outcome !== "committed" ||
          next.actor !== row.actor ||
          next.profile === row.profile ||
          !nextParsed ||
          nextParsed.kind !== "TaskMovedIn" ||
          nextParsed.move_id !== parsed.move_id ||
          nextParsed.original_seq !== parsed.original_seq ||
          nextParsed.occurred_at !== parsed.occurred_at ||
          arrTask?.id !== depTask?.id
        ) {
          throw new MigrationRefusal(
            "source_invalid",
            `Committed TaskMovedOut at seq=${row.seq} lacks matching contiguous TaskMovedIn at seq=${row.seq + 1}`,
            2,
          );
        }
      }
    }
  }

  // Verify profile_deletions equals committed ProfileDeleted set
  if (deletions.length !== committedDeleted.size) {
    throw new MigrationRefusal(
      "source_invalid",
      `Source profile_deletions (${deletions.length}) mismatches ProfileDeleted rows (${committedDeleted.size})`,
      2,
    );
  }
  for (const d of deletions) {
    if (committedDeleted.get(d.profile) !== d.deleted_at) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source profile_deletions mismatch for profile ${d.profile}`,
        2,
      );
    }
  }

  const sqliteSeq =
    sourceDb
      .query<{ seq: number }, []>(
        "SELECT seq FROM sqlite_sequence WHERE name = 'op_log'",
      )
      .get()?.seq ?? 0;

  const restoredRow = sourceDb
    .query<{ generation: string }, []>(
      `SELECT json_extract(event, '$.generation') AS generation
       FROM op_log
       WHERE profile IS NULL AND actor = 'snapshot-restore'
         AND outcome = 'committed'
         AND json_extract(event, '$.kind') = 'DatabaseRestored'
       ORDER BY seq DESC LIMIT 1`,
    )
    .get();
  const publicGeneration = restoredRow?.generation ?? "initial";

  const cleanupRows = sourceDb
    .query<{ profile_id: string; task_id: string }, []>(
      "SELECT profile_id, task_id FROM attachment_cleanup",
    )
    .all();
  const c15CleanupPairs = new Set(
    cleanupRows.map((r) => `${hexKey(r.profile_id)}/${hexKey(r.task_id)}`),
  );

  return {
    profiles,
    owners,
    tokens,
    sessionsOmitted,
    opRows,
    opPurgedIds,
    sqliteSeq,
    publicGeneration,
    c15CleanupPairs,
  };
}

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

  let sourceHandle: ReturnType<typeof stageSourceCopy> | undefined;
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
    mkdirSync(stagedSnapshotsDir, { mode: 0o700 });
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
      return {
        mode: "dry_run",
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
          sha256: null,
          bytes: null,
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
          db_count: sortedPurgedUnion.length,
          journal_count: sortedPurgedUnion.length,
          healed_from_journal: healedFromJournal,
          journal_sha256: journalDigest.sha256,
        },
        auth: {
          has_owner: verification.hasOwner,
          tokens_migrated: verification.tokensMigrated,
          sessions_omitted: src.sessionsOmitted,
        },
        attachments: {
          copied_count: attResult.items.length,
          copied_bytes: attResult.copiedBytes,
          missing_active_count: attResult.missingActiveCount,
          missing_historical_count: attResult.missingHistoricalCount,
          orphaned_skipped_count: attResult.orphanedSkippedCount,
          unmanaged_or_link_preserved: attachmentCollector.unmanagedOrLinkCount,
          items: attResult.items,
        },
        baseline_snapshot: null,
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

    // --- Atomic Publish Sequence (target.db rename is the final commit point) ---
    // 1. Publish managed attachments (only if any images copied)
    if (attResult.items.length > 0) {
      if (emptyState?.attachmentsDirExisted) {
        for (const entry of readdirSync(stagedAttachmentsDir)) {
          const dst = join(paths.targetAttachmentsDir, entry);
          renameSync(join(stagedAttachmentsDir, entry), dst);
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
          mkdirSync(attParent, { recursive: true, mode: 0o700 });
          for (const dir of missingParents.reverse()) {
            if (!createdDirs.includes(dir)) createdDirs.push(dir);
          }
        }
        renameSync(stagedAttachmentsDir, paths.targetAttachmentsDir);
        rollbackPaths.push(paths.targetAttachmentsDir);
        syncFile(attParent);
      }
    }

    // 2. Publish snapshots/purged.json and baseline "post-migration" snapshot
    const targetSnapshotsDir = join(dirname(paths.targetPath), "snapshots");
    if (!emptyState?.snapshotsDirExisted) {
      mkdirSync(targetSnapshotsDir, { mode: 0o700 });
      createdDirs.push(targetSnapshotsDir);
    }
    const targetJournal = journalPath(targetSnapshotsDir);
    renameSync(journalPath(stagedSnapshotsDir), targetJournal);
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
    chmodSync(stagedTargetPath, 0o600);
    syncFile(stagedTargetPath);
    const stagedTargetDigest = sha256File(
      stagedTargetPath,
      "verification_failed",
    );

    options.hooks?.beforePublishTargetDb?.();
    sourceHandle.verifySourceUnchanged();

    // 4. COMMIT POINT: publish target.db atomically
    renameSync(stagedTargetPath, paths.targetPath);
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
    stageArea.cleanup();

    return {
      mode: "migrate",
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
        sha256: finalTargetDigest.sha256,
        bytes: finalTargetDigest.bytes,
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
        db_count: sortedPurgedUnion.length,
        journal_count: sortedPurgedUnion.length,
        healed_from_journal: healedFromJournal,
        journal_sha256: journalDigest.sha256,
      },
      auth: {
        has_owner: verification.hasOwner,
        tokens_migrated: verification.tokensMigrated,
        sessions_omitted: src.sessionsOmitted,
      },
      attachments: {
        copied_count: attResult.items.length,
        copied_bytes: attResult.copiedBytes,
        missing_active_count: attResult.missingActiveCount,
        missing_historical_count: attResult.missingHistoricalCount,
        orphaned_skipped_count: attResult.orphanedSkippedCount,
        unmanaged_or_link_preserved: attachmentCollector.unmanagedOrLinkCount,
        items: attResult.items,
      },
      baseline_snapshot: {
        id: baselineManifest.id,
        reason: baselineManifest.reason,
        schema_version: baselineManifest.schema_version,
        seq: baselineManifest.seq,
        size: baselineManifest.size,
        sha256: baselineManifest.sha256,
        path: baselineManifest.path,
      },
      warnings,
      verified: {
        source_integrity: true,
        three_way_rebuild_match: true,
        task_history_match: true,
        purge_redaction_complete: true,
        pending_migration_none: true,
      },
    };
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
  let sourceHandle: ReturnType<typeof stageSourceCopy> | undefined;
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
    const journalDigest = existsSync(targetJournalFile)
      ? sha256File(targetJournalFile, "verification_failed")
      : null;

    const targetDigest = sha256File(paths.targetPath, "verification_failed");
    const targetHasSidecars =
      existsSync(`${paths.targetPath}-wal`) ||
      existsSync(`${paths.targetPath}-shm`);
    targetDb = new Database(
      targetHasSidecars
        ? paths.targetPath
        : `${pathToFileURL(paths.targetPath).href}?immutable=1`,
      {
        readonly: true,
        strict: true,
      },
    );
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
    if (existsSync(targetSnapshotsDir)) {
      for (const name of readdirSync(targetSnapshotsDir)) {
        if (!/^[a-f0-9-]{36}\.json$/u.test(name)) continue;
        const manifest = JSON.parse(
          readFileSync(join(targetSnapshotsDir, name), "utf8"),
        ) as {
          id: string;
          reason: string;
          schema_version: number;
          seq: number;
          size: number;
          sha256: string;
          path: string;
          created_at: string;
          task_counts: readonly {
            profile: string;
            name: string;
            count: number;
          }[];
        };
        if (manifest.reason === "post-migration") {
          verifySnapshot({
            ...manifest,
            path: join(targetSnapshotsDir, `${manifest.id}.sqlite`),
          } as Parameters<typeof verifySnapshot>[0]);
          baselineSummary = {
            id: manifest.id,
            reason: manifest.reason,
            schema_version: manifest.schema_version,
            seq: manifest.seq,
            size: manifest.size,
            sha256: manifest.sha256,
            path: join(targetSnapshotsDir, `${manifest.id}.sqlite`),
          };
          break;
        }
      }
    }

    const stability = sourceHandle.verifySourceUnchanged();
    return {
      mode: "verify_only",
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
        sha256: targetDigest.sha256,
        bytes: targetDigest.bytes,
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
        db_count: targetPurgedRows.length,
        journal_count: journal.ids.length,
        healed_from_journal: healedFromJournal,
        journal_sha256: journalDigest?.sha256 ?? null,
      },
      auth: {
        has_owner: verification.hasOwner,
        tokens_migrated: verification.tokensMigrated,
        sessions_omitted: src.sessionsOmitted,
      },
      attachments: {
        copied_count: attCheck.items.length,
        copied_bytes: attCheck.copiedBytes,
        missing_active_count: attCheck.missingActiveCount,
        missing_historical_count: attCheck.missingHistoricalCount,
        orphaned_skipped_count: attCheck.orphanedSkippedCount,
        unmanaged_or_link_preserved: attachmentCollector.unmanagedOrLinkCount,
        items: attCheck.items,
      },
      baseline_snapshot: baselineSummary,
      warnings: attCheck.warnings,
      verified: {
        source_integrity: true,
        three_way_rebuild_match: true,
        task_history_match: true,
        purge_redaction_complete: true,
        pending_migration_none: true,
      },
    };
  } finally {
    targetDb?.close(true);
    sourceHandle?.close();
    stageArea.cleanup();
  }
}

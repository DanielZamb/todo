import { Database } from "bun:sqlite";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { TaskId } from "@todo/domain";
import type { Event, TaskHistoryRedacted } from "@todo/domain/history";
import { hexKey } from "../attachments/purge-cleanup.ts";
import { currentVersion, pendingMigration } from "../migrations/migrate.ts";
import {
  collectHistoryOraclePairs,
  referencesTaskId,
  verifyTaskHistoryAgainstC15Oracle,
} from "./history-oracle.ts";
import { inspectOpLog } from "./replay.ts";
import { MigrationRefusal } from "./types.ts";
import {
  assertDeepEqual,
  readNormalizedC15Source,
  readSnapshotOfTarget,
  rebuildAndCompareTarget,
} from "./verify-snapshots.ts";

export { collectHistoryOraclePairs, referencesTaskId };

export function verifyMigration(input: {
  readonly sourceDb: Database;
  readonly targetDb: Database;
  readonly stageDir: string;
  readonly sourceAttachmentRoot: string;
  readonly targetAttachmentRoot: string;
  readonly targetAttachmentsOnDisk: string;
  readonly journalIds: readonly TaskId[];
  readonly healedFromJournal: readonly TaskId[];
}) {
  const { targetDb, stageDir } = input;

  // 1. Target schema header, version, integrity, FKs, pendingMigration === undefined
  const appId = targetDb
    .query<{ application_id: number }, []>("PRAGMA application_id")
    .get()?.application_id;
  if (appId !== 0x544f444f) {
    throw new MigrationRefusal(
      "verification_failed",
      `Target application_id expected 0x544f444f, got ${String(appId)}`,
      1,
    );
  }
  const userVersion = targetDb
    .query<{ user_version: number }, []>("PRAGMA user_version")
    .get()?.user_version;
  if (userVersion !== currentVersion) {
    throw new MigrationRefusal(
      "verification_failed",
      `Target user_version expected ${currentVersion}, got ${String(userVersion)}`,
      1,
    );
  }
  if (pendingMigration(targetDb) !== undefined) {
    throw new MigrationRefusal(
      "verification_failed",
      "Target database still reports pendingMigration !== undefined",
      1,
    );
  }
  const integrity = targetDb
    .query<{ integrity_check: string }, []>("PRAGMA integrity_check")
    .get()?.integrity_check;
  if (integrity !== "ok") {
    throw new MigrationRefusal(
      "verification_failed",
      `Target integrity_check failed: ${String(integrity)}`,
      1,
    );
  }
  const fkErrors = targetDb.query("PRAGMA foreign_key_check").all();
  if (fkErrors.length > 0) {
    throw new MigrationRefusal(
      "verification_failed",
      `Target violates foreign keys (${fkErrors.length} rows)`,
      1,
    );
  }

  // 2. Verify op_log backfill, sqlite_sequence, and contiguous TaskMovedOut/TaskMovedIn pairing
  const opStats = inspectOpLog(targetDb);
  const badActors = targetDb
    .query<{ seq: number }, []>(
      "SELECT seq FROM op_log WHERE actor_kind <> 'unknown' OR actor_label IS NOT NULL LIMIT 1",
    )
    .all();
  if (badActors.length > 0) {
    throw new MigrationRefusal(
      "verification_failed",
      `Expected actor_kind='unknown' and actor_label=NULL on all migrated rows (seq=${badActors[0]?.seq})`,
      1,
    );
  }
  const sqliteSeq =
    targetDb
      .query<{ seq: number }, []>(
        "SELECT seq FROM sqlite_sequence WHERE name = 'op_log'",
      )
      .get()?.seq ?? 0;
  if (opStats.maxSeq !== null && sqliteSeq < opStats.maxSeq) {
    throw new MigrationRefusal(
      "verification_failed",
      `sqlite_sequence (${sqliteSeq}) < max(op_log.seq) (${opStats.maxSeq})`,
      1,
    );
  }

  const moveDepartures = targetDb
    .query<
      {
        seq: number;
        actor: string;
        profile: string | null;
        move_id: string;
        task_id: string;
        original_seq: number | null;
        occurred_at: string;
      },
      []
    >(
      `SELECT seq, actor, profile,
         json_extract(event, '$.move_id') AS move_id,
         json_extract(event, '$.task.id') AS task_id,
         json_extract(event, '$.original_seq') AS original_seq,
         json_extract(event, '$.occurred_at') AS occurred_at
       FROM op_log
       WHERE outcome = 'committed' AND json_extract(event, '$.kind') = 'TaskMovedOut'`,
    )
    .all();
  for (const dep of moveDepartures) {
    const arrivals = targetDb
      .query(
        `SELECT seq FROM op_log
         WHERE seq = ? AND outcome = 'committed'
           AND actor = ? AND profile IS NOT ?
           AND json_extract(event, '$.kind') = 'TaskMovedIn'
           AND json_extract(event, '$.move_id') = ?
           AND json_extract(event, '$.task.id') = ?
           AND json_extract(event, '$.original_seq') IS ?
           AND json_extract(event, '$.occurred_at') = ?`,
      )
      .all(
        dep.seq + 1,
        dep.actor,
        dep.profile,
        dep.move_id,
        dep.task_id,
        dep.original_seq,
        dep.occurred_at,
      );
    if (arrivals.length !== 1) {
      throw new MigrationRefusal(
        "verification_failed",
        `Committed TaskMovedOut at seq=${dep.seq} lacks contiguous TaskMovedIn at seq=${dep.seq + 1}`,
        1,
      );
    }
  }

  // 3. Build independent rebuild-verify.db from migrated op_log + profiles + purged_tasks (ADR-0011)
  let targetView = readSnapshotOfTarget(targetDb);
  rebuildAndCompareTarget(targetDb, targetView, stageDir);

  // 4. Independent task_history check against c15 history-reads predicates on target op_log
  verifyTaskHistoryAgainstC15Oracle(targetDb, targetView);

  // 5. Compare (A) targetDb == (C) normalized sourceDb
  const sourceView = readNormalizedC15Source({
    sourceDb: input.sourceDb,
    sourceAttachmentRoot: input.sourceAttachmentRoot,
    targetAttachmentRoot: input.targetAttachmentRoot,
  });

  assertDeepEqual("A vs C profiles", targetView.profiles, sourceView.profiles);
  assertDeepEqual(
    "A deleted profiles vs C profile_deletions",
    targetView.deletedProfiles,
    sourceView.deletedProfiles,
  );

  if (input.healedFromJournal.length === 0) {
    assertDeepEqual("A vs C tasks", targetView.tasks, sourceView.tasks);
    assertDeepEqual(
      "A vs C projects",
      targetView.projects,
      sourceView.projects,
    );
    assertDeepEqual("A vs C tags", targetView.tags, sourceView.tags);
    assertDeepEqual("A vs C series", targetView.series, sourceView.series);
    assertDeepEqual(
      "A vs C task_dependencies",
      targetView.edges,
      sourceView.edges,
    );
  } else {
    const healed = new Set<string>(input.healedFromJournal);
    const filteredSourceTasks = sourceView.tasks.filter(
      (t) => !healed.has(t.id),
    );
    assertDeepEqual(
      "A vs C tasks (minus healed purged IDs)",
      targetView.tasks,
      filteredSourceTasks,
    );
    const filteredSourceEdges = sourceView.edges.filter(
      (e) => !healed.has(e.dependent_id) && !healed.has(e.blocker_id),
    );
    assertDeepEqual(
      "A vs C task_dependencies (minus healed purged edges)",
      targetView.edges,
      filteredSourceEdges,
    );
    const targetProjectIds = new Set(targetView.projects.map((p) => p.id));
    for (const p of targetView.projects) {
      const srcP = sourceView.projects.find((x) => x.id === p.id);
      assertDeepEqual(`A vs C project ${p.id}`, p, srcP);
    }
    for (const p of sourceView.projects) {
      if (!targetProjectIds.has(p.id)) {
        const usedByRetained =
          targetView.tasks.some((t) => t.payload.project_id === p.id) ||
          targetView.series.some((s) => s.payload.task.project_id === p.id);
        if (usedByRetained) {
          throw new MigrationRefusal(
            "verification_failed",
            `Retained project ${p.id} dropped during journal purge heal`,
            1,
          );
        }
      }
    }
    const targetTagIds = new Set(targetView.tags.map((t) => t.id));
    for (const tag of targetView.tags) {
      const srcT = sourceView.tags.find((x) => x.id === tag.id);
      assertDeepEqual(`A vs C tag ${tag.id}`, tag, srcT);
    }
    for (const tag of sourceView.tags) {
      if (!targetTagIds.has(tag.id)) {
        const usedByRetained =
          targetView.tasks.some((t) => t.payload.tags.includes(tag.id)) ||
          targetView.series.some((s) => s.payload.task.tags.includes(tag.id));
        if (usedByRetained) {
          throw new MigrationRefusal(
            "verification_failed",
            `Retained tag ${tag.id} dropped during journal purge heal`,
            1,
          );
        }
      }
    }
    const targetSeriesIds = new Set(targetView.series.map((s) => s.id));
    for (const s of targetView.series) {
      const srcS = sourceView.series.find((x) => x.id === s.id);
      assertDeepEqual(`A vs C series ${s.id}`, s, srcS);
    }
    for (const s of sourceView.series) {
      if (!targetSeriesIds.has(s.id)) {
        const usedByRetained = targetView.tasks.some(
          (t) =>
            t.payload.occurrence?.series_id === s.id ||
            `legacy-series:${t.id}` === s.id,
        );
        if (usedByRetained) {
          throw new MigrationRefusal(
            "verification_failed",
            `Retained series ${s.id} dropped during journal purge heal`,
            1,
          );
        }
      }
    }
  }

  // Verify every task's project_id and tags resolve inside target projections
  const validProjects = new Map(
    targetView.projects.map((p) => [`${p.profile_id}\0${p.id}`, p]),
  );
  const validTags = new Map(
    targetView.tags.map((t) => [`${t.profile_id}\0${t.id}`, t]),
  );
  for (const t of targetView.tasks) {
    if (
      t.payload.project_id !== null &&
      !validProjects.has(`${t.profile_id}\0${t.payload.project_id}`)
    ) {
      throw new MigrationRefusal(
        "verification_failed",
        `Task ${t.id} references missing project ${t.payload.project_id}`,
        1,
      );
    }
    for (const tagId of t.payload.tags) {
      if (!validTags.has(`${t.profile_id}\0${tagId}`)) {
        throw new MigrationRefusal(
          "verification_failed",
          `Task ${t.id} references missing tag ${tagId}`,
          1,
        );
      }
    }
  }

  // Verify op_log row count & seq sequence match source
  const targetSeqs = targetDb
    .query<{ seq: number }, []>("SELECT seq FROM op_log ORDER BY seq")
    .all()
    .map((r) => r.seq);
  const sourceSeqs = sourceView.srcOpLogRows.map((r) => r.seq);
  assertDeepEqual("A vs C op_log seq list", targetSeqs, sourceSeqs);

  // Verify canonical op_log equality when no unredacted journal heal rewrote events
  if (input.healedFromJournal.length === 0) {
    const tmpCanonical = new Database(":memory:", { strict: true });
    try {
      tmpCanonical.exec(
        `CREATE TABLE op_log (
          seq INTEGER PRIMARY KEY, actor TEXT NOT NULL, actor_kind TEXT NOT NULL,
          actor_label TEXT, profile TEXT, entity_version INTEGER NOT NULL,
          event TEXT NOT NULL, from_version INTEGER, to_version INTEGER,
          outcome TEXT NOT NULL, reason TEXT
        ) STRICT;`,
      );
      const ins = tmpCanonical.prepare(
        "INSERT INTO op_log VALUES (?, ?, 'unknown', NULL, ?, ?, ?, ?, ?, ?, ?)",
      );
      for (const row of sourceView.srcOpLogRows) {
        const parsed = JSON.parse(row.event) as Record<string, unknown>;
        const kind = parsed.kind;
        const relocatedEvent =
          row.outcome === "committed" &&
          typeof kind === "string" &&
          kind !== "AuthChanged" &&
          kind !== "ProfileDeleted" &&
          kind !== "ReminderFired" &&
          kind !== "DatabaseRestored"
            ? sourceView.relocateForCanonical(
                parsed as unknown as Event | TaskHistoryRedacted,
              )
            : parsed;
        ins.run(
          row.seq,
          row.actor,
          row.profile,
          row.entity_version,
          JSON.stringify(relocatedEvent),
          row.from_version,
          row.to_version,
          row.outcome,
          row.reason,
        );
      }
      ins.finalize();
      const sourceCanon = inspectOpLog(tmpCanonical);
      assertDeepEqual(
        "A vs C canonical op_log SHA-256",
        opStats.canonicalSha256,
        sourceCanon.canonicalSha256,
      );
    } finally {
      tmpCanonical.close();
    }
  }

  // 6. Verify purged completeness (tables, op_log, journal, and attachments on disk)
  const expectedPurged = [...new Set(input.journalIds)].sort();
  assertDeepEqual(
    "A purged_tasks vs purged.json union",
    targetView.purged,
    expectedPurged,
  );
  if (targetView.purged.length > 0) {
    const purgedSet = new Set(targetView.purged);
    for (const t of targetView.tasks) {
      if (purgedSet.has(t.id)) {
        throw new MigrationRefusal(
          "verification_failed",
          `Purged task ${t.id} still present in target tasks table`,
          1,
        );
      }
    }
    for (const e of targetView.edges) {
      if (purgedSet.has(e.dependent_id) || purgedSet.has(e.blocker_id)) {
        throw new MigrationRefusal(
          "verification_failed",
          "Purged task edge still present in task_dependencies",
          1,
        );
      }
    }
    const nonRedactedRows = targetDb
      .query<{ seq: number; event: string }, []>(
        "SELECT seq, event FROM op_log WHERE json_extract(event, '$.kind') <> 'TaskHistoryRedacted'",
      )
      .all();
    for (const r of nonRedactedRows) {
      const parsed = JSON.parse(r.event);
      for (const id of purgedSet) {
        if (referencesTaskId(parsed, id)) {
          throw new MigrationRefusal(
            "verification_failed",
            `Unredacted op_log seq=${r.seq} leaks purged task id ${id}`,
            1,
          );
        }
      }
    }
    const redactedRows = targetDb
      .query<{ seq: number; event: string }, []>(
        "SELECT seq, event FROM op_log WHERE json_extract(event, '$.kind') = 'TaskHistoryRedacted'",
      )
      .all();
    for (const r of redactedRows) {
      const parsed = JSON.parse(r.event) as {
        replay?: {
          tasks?: Array<{
            before?: { id?: string } | null;
            after?: { id?: string } | null;
          }>;
        };
      };
      for (const change of parsed.replay?.tasks ?? []) {
        for (const candidate of [change.before?.id, change.after?.id]) {
          if (
            typeof candidate === "string" &&
            purgedSet.has(candidate as TaskId)
          ) {
            throw new MigrationRefusal(
              "verification_failed",
              `Redacted op_log seq=${r.seq} replay.tasks leaks purged task id ${candidate}`,
              1,
            );
          }
        }
      }
    }
    if (existsSync(input.targetAttachmentsOnDisk)) {
      const purgedTaskSegs = new Set(targetView.purged.map((id) => hexKey(id)));
      for (const profileDir of readdirSync(input.targetAttachmentsOnDisk)) {
        const pPath = join(input.targetAttachmentsOnDisk, profileDir);
        for (const taskDir of readdirSync(pPath)) {
          if (purgedTaskSegs.has(taskDir)) {
            throw new MigrationRefusal(
              "verification_failed",
              `Purged task attachment directory exists on target disk: ${join(pPath, taskDir)}`,
              1,
            );
          }
        }
      }
    }
  }

  // 7. Verify auth, store_state, attachment_cleanup
  const targetOwner = targetDb
    .query<{ singleton: number; passphrase_hash: string }, []>(
      "SELECT singleton, passphrase_hash FROM owner ORDER BY singleton",
    )
    .all();
  assertDeepEqual("A vs C owner", targetOwner, sourceView.owner);

  const targetCreds = targetDb
    .query<
      {
        id: string;
        kind: string;
        secret_hash: string;
        name: string;
        profile: string | null;
        scope: string;
        created_at: string;
        expires_at: string;
        revoked_at: string | null;
      },
      []
    >(
      `SELECT id, kind, secret_hash, name, profile, scope, created_at, expires_at, revoked_at
       FROM credentials ORDER BY id`,
    )
    .all();
  if (targetCreds.some((c) => c.kind !== "token")) {
    throw new MigrationRefusal(
      "verification_failed",
      "Target credentials unexpectedly contains non-token rows",
      1,
    );
  }
  assertDeepEqual("A vs C token credentials", targetCreds, sourceView.tokens);

  const stateRow = targetDb
    .query<{ generation: number; public_generation: string }, []>(
      "SELECT generation, public_generation FROM store_state WHERE singleton = 1",
    )
    .get();
  if (
    stateRow?.generation !== 1 ||
    stateRow.public_generation !== sourceView.publicGeneration
  ) {
    throw new MigrationRefusal(
      "verification_failed",
      `Target store_state mismatch: got ${JSON.stringify(stateRow)}, expected public_generation=${sourceView.publicGeneration}`,
      1,
    );
  }

  const cleanupCount =
    targetDb
      .query<{ count: number }, []>(
        "SELECT count(*) AS count FROM attachment_cleanup",
      )
      .get()?.count ?? -1;
  if (cleanupCount !== 0) {
    throw new MigrationRefusal(
      "verification_failed",
      `Target attachment_cleanup expected 0 rows, got ${cleanupCount}`,
      1,
    );
  }

  targetView = readSnapshotOfTarget(targetDb);
  return {
    opStats,
    sqliteSequence: sqliteSeq,
    profiles: {
      total: targetView.profiles.length,
      deleted: targetView.deletedProfiles.length,
      live: targetView.profiles.length - targetView.deletedProfiles.length,
    },
    projections: {
      tasksTotal: targetView.tasks.length,
      tasksLive: targetView.tasks.filter((t) => t.payload.deleted_at === null)
        .length,
      tasksDeleted: targetView.tasks.filter(
        (t) => t.payload.deleted_at !== null,
      ).length,
      projects: targetView.projects.length,
      tags: targetView.tags.length,
      series: targetView.series.length,
      taskDependencies: targetView.edges.length,
      taskHistoryKeys: targetView.taskHistory.length,
    },
    publicGeneration: stateRow.public_generation,
    hasOwner: targetOwner.length === 1,
    tokensMigrated: targetCreds.length,
  };
}

export type VerificationSummary = ReturnType<typeof verifyMigration>;

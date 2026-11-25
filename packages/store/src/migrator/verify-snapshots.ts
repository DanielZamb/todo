import { Database } from "bun:sqlite";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Profile, Project, Series, Tag, Task } from "@todo/domain";
import {
  type Event,
  liveTask,
  type TaskHistoryRedacted,
} from "@todo/domain/history";
import { Schema } from "effect";
import { migrate } from "../migrations/migrate.ts";
import {
  createAttachmentCollector,
  relocateEventAttachments,
  relocateTaskAttachments,
} from "./attachments.ts";
import { rebuildProjectionsFromOpLog } from "./replay.ts";
import { MigrationRefusal } from "./types.ts";

const decodeProfile = Schema.decodeUnknownSync(Profile);
const decodeProject = Schema.decodeUnknownSync(Project);
const decodeTag = Schema.decodeUnknownSync(Tag);
const decodeSeries = Schema.decodeUnknownSync(Series);
const decodeTask = Schema.decodeUnknownSync(Task);
const decodeTaskId = Schema.decodeUnknownSync(
  Schema.Struct({ id: Schema.String }),
);

export function assertDeepEqual(
  label: string,
  actual: unknown,
  expected: unknown,
) {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new MigrationRefusal(
      "verification_failed",
      `Verification mismatch for ${label}`,
      1,
    );
  }
}

export function readSnapshotOfTarget(db: Database) {
  const profiles = db
    .query("SELECT id, name, created_at, updated_at FROM profiles ORDER BY id")
    .all()
    .map((row) => decodeProfile(row));
  const deletedProfiles = db
    .query<{ profile: string }, []>(
      `SELECT DISTINCT profile FROM op_log
       WHERE profile IS NOT NULL AND outcome = 'committed'
         AND json_extract(event, '$.kind') = 'ProfileDeleted'
       ORDER BY profile`,
    )
    .all()
    .map((r) => r.profile);
  const projects = db
    .query(
      "SELECT id, profile_id, name, created_at, updated_at FROM projects ORDER BY id",
    )
    .all()
    .map((row) => decodeProject(row));
  const tags = db
    .query("SELECT id, profile_id, name FROM tags ORDER BY id")
    .all()
    .map((row) => decodeTag(row));
  const series = db
    .query<{ id: string; profile_id: string; payload: string }, []>(
      "SELECT id, profile_id, payload FROM series ORDER BY id",
    )
    .all()
    .map((row) => ({
      id: row.id,
      profile_id: row.profile_id,
      payload: decodeSeries(JSON.parse(row.payload)),
    }));
  const tasks = db
    .query<{ id: string; profile_id: string; payload: string }, []>(
      "SELECT id, profile_id, payload FROM tasks ORDER BY id",
    )
    .all()
    .map((row) => ({
      id: row.id,
      profile_id: row.profile_id,
      payload: decodeTask(JSON.parse(row.payload)),
    }));
  const edges = db
    .query<
      { profile_id: string; dependent_id: string; blocker_id: string },
      []
    >(
      `SELECT profile_id, dependent_id, blocker_id FROM task_dependencies
       ORDER BY profile_id, dependent_id, blocker_id`,
    )
    .all();
  const purged = db
    .query<{ id: string }, []>("SELECT id FROM purged_tasks ORDER BY id")
    .all()
    .map((r) => decodeTaskId(r).id);
  const taskHistory = db
    .query<{ profile: string; task_id: string; seq: number }, []>(
      "SELECT profile, task_id, seq FROM task_history ORDER BY profile, task_id, seq",
    )
    .all();
  return {
    profiles,
    deletedProfiles,
    projects,
    tags,
    series,
    tasks,
    edges,
    purged,
    taskHistory,
  };
}

export type TargetProjectionSnapshot = ReturnType<typeof readSnapshotOfTarget>;

export function readNormalizedC15Source(input: {
  readonly sourceDb: Database;
  readonly sourceAttachmentRoot: string;
  readonly targetAttachmentRoot: string;
}) {
  const { sourceDb, sourceAttachmentRoot, targetAttachmentRoot } = input;
  const profiles = sourceDb
    .query("SELECT id, name, created_at, updated_at FROM profiles ORDER BY id")
    .all()
    .map((row) => decodeProfile(row));
  const deletedProfiles = sourceDb
    .query<{ profile: string }, []>(
      "SELECT profile FROM profile_deletions ORDER BY profile",
    )
    .all()
    .map((r) => r.profile);
  const projects = sourceDb
    .query(
      "SELECT id, profile_id, name, created_at, updated_at FROM projects ORDER BY id",
    )
    .all()
    .map((row) => decodeProject(row));
  const tags = sourceDb
    .query("SELECT id, profile_id, name FROM tags ORDER BY id")
    .all()
    .map((row) => decodeTag(row));
  const series = sourceDb
    .query<{ id: string; payload: string }, []>(
      "SELECT id, payload FROM series ORDER BY id",
    )
    .all()
    .map((row) => {
      const payload = decodeSeries(JSON.parse(row.payload));
      return { id: row.id, profile_id: payload.profile_id, payload };
    });

  const collector = createAttachmentCollector();
  const tasks = sourceDb
    .query<{ id: string; payload: string }, []>(
      "SELECT id, payload FROM tasks ORDER BY id",
    )
    .all()
    .map((row) => {
      const converted = liveTask(JSON.parse(row.payload));
      const relocated = relocateTaskAttachments(
        converted,
        sourceAttachmentRoot,
        targetAttachmentRoot,
        collector,
        true,
      );
      const validated = decodeTask(relocated);
      return {
        id: validated.id,
        profile_id: validated.profile_id,
        payload: validated,
      };
    });

  // Cross-check c15 task_tags against task.payload.tags and task_versions.
  const taskTagRows = sourceDb
    .query<{ task_id: string; tag_id: string }, []>(
      "SELECT task_id, tag_id FROM task_tags ORDER BY task_id, tag_id",
    )
    .all();
  const tagsByTask = new Map<string, string[]>();
  for (const row of taskTagRows) {
    const list = tagsByTask.get(row.task_id) ?? [];
    list.push(row.tag_id);
    tagsByTask.set(row.task_id, list);
  }
  const versionRows = new Map<string, number>(
    sourceDb
      .query<{ id: string; version: number }, []>(
        "SELECT id, version FROM task_versions",
      )
      .all()
      .map((r) => [r.id, r.version]),
  );
  for (const task of tasks) {
    const tableTags = (tagsByTask.get(task.id) ?? []).slice().sort();
    const payloadTags = [...task.payload.tags].sort();
    assertDeepEqual(`c15 task_tags for ${task.id}`, payloadTags, tableTags);
    const v = versionRows.get(task.id);
    if (v !== task.payload.version) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source task_versions mismatch for task ${task.id}: ${String(v)} vs ${task.payload.version}`,
        2,
      );
    }
  }

  const edges = sourceDb
    .query<
      { profile_id: string; dependent_id: string; blocker_id: string },
      []
    >(
      `SELECT profile_id, dependent_id, blocker_id FROM task_dependencies
       ORDER BY profile_id, dependent_id, blocker_id`,
    )
    .all();

  const owner = sourceDb
    .query<{ singleton: number; passphrase_hash: string }, []>(
      "SELECT singleton, passphrase_hash FROM owner ORDER BY singleton",
    )
    .all();

  const tokens = sourceDb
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
       FROM credentials WHERE kind = 'token' ORDER BY id`,
    )
    .all();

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

  // Also compute expected source op_log canonical digest with Q4 attachment relocation applied.
  const srcOpLogRows = sourceDb
    .query<
      {
        seq: number;
        actor: string;
        profile: string | null;
        entity_version: number;
        event: string;
        from_version: number | null;
        to_version: number | null;
        outcome: string;
        reason: string | null;
      },
      []
    >(
      `SELECT seq, actor, profile, entity_version, event, from_version, to_version, outcome, reason
       FROM op_log ORDER BY seq`,
    )
    .all();

  return {
    profiles,
    deletedProfiles,
    projects,
    tags,
    series,
    tasks,
    edges,
    owner,
    tokens,
    publicGeneration,
    srcOpLogRows,
    relocateForCanonical: (event: Event | TaskHistoryRedacted) =>
      relocateEventAttachments(
        event,
        sourceAttachmentRoot,
        targetAttachmentRoot,
        createAttachmentCollector(),
      ),
  };
}

/**
 * Rebuilds an independent verify database from migrated `op_log`, `profiles`,
 * and `purged_tasks` and compares every projection table against `targetDb` (ADR-0011).
 */
export function rebuildAndCompareTarget(
  targetDb: Database,
  targetView: TargetProjectionSnapshot,
  stageDir: string,
) {
  const rebuildPath = join(stageDir, "rebuild-verify.db");
  const rebuildDb = new Database(rebuildPath, {
    create: true,
    readwrite: true,
    strict: true,
  });
  try {
    let allowDomain = true;
    if (
      !("function" in rebuildDb) ||
      typeof rebuildDb.function !== "function"
    ) {
      throw new Error("Bun SQLite cannot register domain write guard");
    }
    rebuildDb.function("domain_write_allowed", () => (allowDomain ? 1 : 0));
    rebuildDb.function("purge_history_allowed", () => 0);
    rebuildDb.exec("PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON;");
    migrate(rebuildDb, 0);

    rebuildDb.exec("BEGIN IMMEDIATE");
    try {
      const insertProfile = rebuildDb.prepare(
        "INSERT INTO profiles(id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
      );
      for (const p of targetView.profiles) {
        insertProfile.run(p.id, p.name, p.created_at, p.updated_at);
      }
      insertProfile.finalize();

      const opRows = targetDb
        .query<
          {
            seq: number;
            actor: string;
            actor_kind: string;
            actor_label: string | null;
            profile: string | null;
            entity_version: number;
            event: string;
            from_version: number | null;
            to_version: number | null;
            outcome: string;
            reason: string | null;
          },
          []
        >(
          `SELECT seq, actor, actor_kind, actor_label, profile, entity_version, event,
             from_version, to_version, outcome, reason
           FROM op_log ORDER BY seq`,
        )
        .all();
      const insertOp = rebuildDb.prepare(
        `INSERT INTO op_log(seq, actor, actor_kind, actor_label, profile, entity_version, event, from_version, to_version, outcome, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const row of opRows) {
        insertOp.run(
          row.seq,
          row.actor,
          row.actor_kind,
          row.actor_label,
          row.profile,
          row.entity_version,
          row.event,
          row.from_version,
          row.to_version,
          row.outcome,
          row.reason,
        );
      }
      insertOp.finalize();

      const insertPurged = rebuildDb.prepare(
        "INSERT INTO purged_tasks(id) VALUES (?) ON CONFLICT DO NOTHING",
      );
      for (const id of targetView.purged) insertPurged.run(id);
      insertPurged.finalize();

      rebuildProjectionsFromOpLog(rebuildDb);
      rebuildDb.exec("COMMIT");
      allowDomain = false;
    } catch (error) {
      if (rebuildDb.inTransaction) rebuildDb.exec("ROLLBACK");
      throw error;
    }

    const rebuildView = readSnapshotOfTarget(rebuildDb);

    assertDeepEqual(
      "A vs B profiles",
      targetView.profiles,
      rebuildView.profiles,
    );
    assertDeepEqual(
      "A vs B projects",
      targetView.projects,
      rebuildView.projects,
    );
    assertDeepEqual("A vs B tags", targetView.tags, rebuildView.tags);
    assertDeepEqual("A vs B series", targetView.series, rebuildView.series);
    assertDeepEqual("A vs B tasks", targetView.tasks, rebuildView.tasks);
    assertDeepEqual(
      "A vs B task_dependencies",
      targetView.edges,
      rebuildView.edges,
    );
    assertDeepEqual(
      "A vs B purged_tasks",
      targetView.purged,
      rebuildView.purged,
    );
    assertDeepEqual(
      "A vs B task_history",
      targetView.taskHistory,
      rebuildView.taskHistory,
    );
  } finally {
    rebuildDb.close(true);
  }
}

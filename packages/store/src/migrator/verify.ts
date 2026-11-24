import { Database } from "bun:sqlite";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Profile, Project, Series, Tag, Task, type TaskId } from "@todo/domain";
import {
  type Event,
  liveTask,
  type OpLogEntry,
  type TaskHistoryRedacted,
} from "@todo/domain/history";
import { Schema } from "effect";
import { hexKey } from "../attachments/purge-cleanup.ts";
import {
  currentVersion,
  migrate,
  pendingMigration,
} from "../migrations/migrate.ts";
import {
  createAttachmentCollector,
  relocateEventAttachments,
  relocateTaskAttachments,
} from "./attachments.ts";
import { inspectOpLog, rebuildProjectionsFromOpLog } from "./replay.ts";
import { MigrationRefusal } from "./types.ts";

const decodeProfile = Schema.decodeUnknownSync(Profile);
const decodeProject = Schema.decodeUnknownSync(Project);
const decodeTag = Schema.decodeUnknownSync(Tag);
const decodeSeries = Schema.decodeUnknownSync(Series);
const decodeTask = Schema.decodeUnknownSync(Task);
const decodeTaskId = Schema.decodeUnknownSync(
  Schema.Struct({ id: Schema.String }),
);

// Evaluate candidate 15's history-reads predicates directly against migrated op_log
// as an independent Oracle for rewrite's trigger-populated `task_history`.
const c15TaskPair =
  "json_extract(event,'$.before.id')=:id OR json_extract(event,'$.after.id')=:id";
const c15TaskChanges = (path: string) =>
  `EXISTS (SELECT 1 FROM json_each(event,'${path}') c WHERE json_extract(c.value,'$.before.id')=:id OR json_extract(c.value,'$.after.id')=:id)`;
const c15Edges = (path: string) =>
  `EXISTS (SELECT 1 FROM json_each(event,'${path}.added') e WHERE json_extract(e.value,'$.dependent_id')=:id OR json_extract(e.value,'$.blocker_id')=:id) OR EXISTS (SELECT 1 FROM json_each(event,'${path}.removed') e WHERE json_extract(e.value,'$.dependent_id')=:id OR json_extract(e.value,'$.blocker_id')=:id)`;
const c15Successor = `${c15TaskPair} OR EXISTS (SELECT 1 FROM json_each(event,'$.next_occurrences') n WHERE json_extract(n.value,'$.id')=:id)`;
const c15Predicates: Record<OpLogEntry["event"]["kind"], string> = {
  TaskCreated: `json_extract(event,'$.task.id')=:id OR ${c15Edges("$.dependencies")}`,
  TaskEdited: c15TaskPair,
  TaskCompleted: c15Successor,
  TaskCancelled: c15Successor,
  TaskReopened: c15TaskPair,
  TaskDeleted: `${c15TaskPair} OR ${c15Edges("$.dependencies")}`,
  TaskPurged: `json_extract(event,'$.before.id')=:id OR ${c15Edges("$.dependencies")}`,
  TaskReverted: `${c15TaskChanges("$.tasks")} OR ${c15Edges("$.dependencies")}`,
  TaskMovedOut: `json_extract(event,'$.task.id')=:id OR ${c15Edges("$.dependencies")}`,
  TaskMovedIn: "json_extract(event,'$.task.id')=:id",
  AttachmentAdded: c15TaskPair,
  AttachmentRemoved: c15TaskPair,
  DependencyAdded:
    "json_extract(event,'$.dependent_id')=:id OR json_extract(event,'$.blocker_id')=:id",
  DependencyRemoved:
    "json_extract(event,'$.dependent_id')=:id OR json_extract(event,'$.blocker_id')=:id",
  ReminderFired: "json_extract(event,'$.task_id')=:id",
  TaskAttemptRejected: `json_extract(event,'$.task_id')=:id OR EXISTS (
    SELECT 1 FROM json_each(event,'$.violations') v
    WHERE json_type(v.value,'$.received.dependent_id')='text'
      AND json_extract(v.value,'$.received.dependent_id')<>''
      AND json_type(v.value,'$.received.blocker_id')='text'
      AND json_extract(v.value,'$.received.blocker_id')<>''
      AND (json_extract(v.value,'$.received.dependent_id')=:id OR json_extract(v.value,'$.received.blocker_id')=:id))`,
  AuthChanged: "0",
  AuthAttemptRejected: "0",
  ProfileDeleted: "0",
  ProfileDeletionRejected: "0",
  DatabaseRestored: "0",
  TaskHistoryRedacted: `EXISTS (SELECT 1 FROM json_each(event,'$.task_ids') t WHERE t.value=:id) OR ${c15TaskChanges("$.replay.tasks")} OR ${c15Edges("$.replay.dependencies")}`,
};
const c15Relevant = `CASE json_extract(event,'$.kind') ${Object.entries(
  c15Predicates,
)
  .map(([kind, predicate]) => `WHEN '${kind}' THEN (${predicate})`)
  .join(" ")} ELSE 0 END`;

const taskSlotKeys = new Set(["task", "before", "after", "next_occurrences"]);
const containerKeys = new Set([
  "tasks",
  "replay",
  "dependencies",
  "added",
  "removed",
  "violations",
  "received",
  "details",
  "witness",
]);

export function referencesTaskId(
  value: unknown,
  id: string,
  inTaskSlot = false,
): boolean {
  if (Array.isArray(value))
    return value.some((item) => referencesTaskId(item, id, inTaskSlot));
  if (value === null || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (
    (inTaskSlot && record.id === id) ||
    record.task_id === id ||
    record.dependent_id === id ||
    record.blocker_id === id
  ) {
    return true;
  }
  if (Array.isArray(record.path) && record.path.includes(id)) return true;
  for (const key of Object.keys(record)) {
    if (taskSlotKeys.has(key) && referencesTaskId(record[key], id, true)) {
      return true;
    }
    if (containerKeys.has(key) && referencesTaskId(record[key], id, false)) {
      return true;
    }
  }
  return false;
}

function collectReferencedTaskIds(
  value: unknown,
  out: Set<string>,
  inTaskSlot = false,
): void {
  if (Array.isArray(value)) {
    for (const item of value) collectReferencedTaskIds(item, out, inTaskSlot);
    return;
  }
  if (value === null || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  if (inTaskSlot && typeof record.id === "string" && record.id.length > 0) {
    out.add(record.id);
  }
  for (const key of ["task_id", "dependent_id", "blocker_id"] as const) {
    const val = record[key];
    if (typeof val === "string" && val.length > 0) out.add(val);
  }
  if (Array.isArray(record.path)) {
    for (const entry of record.path) {
      if (typeof entry === "string" && entry.length > 0) out.add(entry);
    }
  }
  if (Array.isArray(record.task_ids)) {
    for (const entry of record.task_ids) {
      if (typeof entry === "string" && entry.length > 0) out.add(entry);
    }
  }
  for (const key of Object.keys(record)) {
    if (taskSlotKeys.has(key)) {
      collectReferencedTaskIds(record[key], out, true);
    } else if (containerKeys.has(key)) {
      collectReferencedTaskIds(record[key], out, false);
    }
  }
}

function assertDeepEqual(label: string, actual: unknown, expected: unknown) {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new MigrationRefusal(
      "verification_failed",
      `Verification mismatch for ${label}`,
      1,
    );
  }
}

function readSnapshotOfTarget(db: Database) {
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

function readNormalizedC15Source(input: {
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

export function collectHistoryOraclePairs(
  targetDb: Database,
  targetView: {
    readonly profiles: readonly { readonly id: string }[];
    readonly deletedProfiles: readonly string[];
    readonly tasks: readonly {
      readonly id: string;
      readonly profile_id: string;
    }[];
    readonly purged: readonly string[];
  },
) {
  const pairKeys = new Set<string>();
  const allProfiles = new Set<string>([
    ...targetView.profiles.map((p) => p.id),
    ...targetView.deletedProfiles,
  ]);
  const allTaskIds = new Set<string>([
    ...targetView.tasks.map((t) => t.id),
    ...targetView.purged,
  ]);
  for (const row of targetDb
    .query<{ profile: string; task_id: string }, []>(
      "SELECT DISTINCT profile, task_id FROM task_history",
    )
    .all()) {
    pairKeys.add(`${row.profile}\0${row.task_id}`);
    allProfiles.add(row.profile);
    allTaskIds.add(row.task_id);
  }
  for (const t of targetView.tasks) {
    pairKeys.add(`${t.profile_id}\0${t.id}`);
  }
  for (const row of targetDb
    .query<{ profile: string; event: string }, []>(
      "SELECT profile, event FROM op_log WHERE profile IS NOT NULL",
    )
    .all()) {
    allProfiles.add(row.profile);
    const ids = new Set<string>();
    collectReferencedTaskIds(JSON.parse(row.event), ids);
    for (const id of ids) {
      allTaskIds.add(id);
      pairKeys.add(`${row.profile}\0${id}`);
    }
  }
  for (const profile of allProfiles) {
    for (const taskId of allTaskIds) {
      pairKeys.add(`${profile}\0${taskId}`);
    }
  }
  return [...pairKeys]
    .map((key) => {
      const sepIdx = key.indexOf("\0");
      return {
        profile: key.slice(0, sepIdx),
        task_id: key.slice(sepIdx + 1),
      };
    })
    .sort(
      (a, b) =>
        (a.profile < b.profile ? -1 : a.profile > b.profile ? 1 : 0) ||
        (a.task_id < b.task_id ? -1 : a.task_id > b.task_id ? 1 : 0),
    );
}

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
  const rebuildPath = join(stageDir, "rebuild-verify.db");
  const rebuildDb = new Database(rebuildPath, {
    create: true,
    readwrite: true,
    strict: true,
  });
  let targetView = readSnapshotOfTarget(targetDb);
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

    // Compare (A) targetDb == (B) rebuildVerifyDb on EVERY projection table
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

  // 4. Independent task_history check against c15 history-reads predicates on target op_log
  const candidatePairs = collectHistoryOraclePairs(targetDb, targetView);
  const c15Query = targetDb.prepare<
    { seq: number },
    { profile: string; id: string }
  >(
    `SELECT seq FROM op_log WHERE profile = :profile AND (${c15Relevant}) ORDER BY seq`,
  );
  const c15HistoryPairs: Array<{
    profile: string;
    task_id: string;
    seq: number;
  }> = [];
  try {
    for (const pair of candidatePairs) {
      for (const hit of c15Query.all({
        profile: pair.profile,
        id: pair.task_id,
      })) {
        c15HistoryPairs.push({
          profile: pair.profile,
          task_id: pair.task_id,
          seq: hit.seq,
        });
      }
    }
  } finally {
    c15Query.finalize();
  }
  c15HistoryPairs.sort(
    (a, b) =>
      (a.profile < b.profile ? -1 : a.profile > b.profile ? 1 : 0) ||
      (a.task_id < b.task_id ? -1 : a.task_id > b.task_id ? 1 : 0) ||
      a.seq - b.seq,
  );
  assertDeepEqual(
    "A task_history vs c15 history-reads predicates",
    targetView.taskHistory,
    c15HistoryPairs,
  );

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
        // Removed only if sole reference was purged task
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
          `Purged task edge still present in task_dependencies`,
          1,
        );
      }
    }
    // Check op_log: no non-redacted event row or TaskHistoryRedacted.replay.tasks may reference a purged task id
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

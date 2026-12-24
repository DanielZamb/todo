import type { Database, SQLQueryBindings } from "bun:sqlite";
import { createHash } from "node:crypto";
import { ProjectId, type Task } from "@todo/domain";
import {
  ActedOpLogEntry,
  Event,
  eventFacts,
  liveTask,
  seriesChanges,
} from "@todo/domain/history";
import { Schema } from "effect";
import type { WriteLease } from "../sqlite/transactions.ts";
import { MigrationRefusal } from "./types.ts";

const decodeEntry = Schema.decodeUnknownSync(ActedOpLogEntry);
const isProjectId = Schema.is(ProjectId);

interface RawOpLogRow {
  readonly seq: number;
  readonly actor: string;
  readonly actor_kind: string;
  readonly actor_label: string | null;
  readonly profile: string | null;
  readonly entity_version: number;
  readonly event: string;
  readonly from_version: number | null;
  readonly to_version: number | null;
  readonly outcome: string;
  readonly reason: string | null;
}

export function createWriteLease(db: Database): WriteLease {
  return Object.freeze({
    all(sql: string, ...bindings: SQLQueryBindings[]) {
      if (!/^\s*SELECT\b/i.test(sql)) {
        throw new Error("Statement is outside the SQLite lease contract");
      }
      const query = db.prepare(sql);
      try {
        return query.all(...bindings);
      } finally {
        query.finalize();
      }
    },
    measureRead: <A>(_phase: unknown, run: () => A) => run(),
    recordRead: () => undefined,
    run(sql: string, ...bindings: SQLQueryBindings[]) {
      const query = db.prepare(sql);
      try {
        return query.run(...bindings);
      } finally {
        query.finalize();
      }
    },
  });
}

function stableJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableJson);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const field = (value as Record<string, unknown>)[key];
      if (field !== undefined) out[key] = stableJson(field);
    }
    return out;
  }
  return value;
}

/**
 * Computes a deterministic digest and event-kind histogram over a target `op_log`.
 * All JSON object keys are normalized in sorted order so formatting whitespace has no effect.
 */
export function inspectOpLog(db: Database) {
  const rows = db
    .query<RawOpLogRow, []>(
      `SELECT seq, actor, actor_kind, actor_label, profile, entity_version, event,
         from_version, to_version, outcome, reason
       FROM op_log ORDER BY seq`,
    )
    .all();

  const hash = createHash("sha256");
  const countsByKind: Record<string, number> = {};
  let committed = 0;
  let rejected = 0;

  for (const row of rows) {
    const parsed = JSON.parse(row.event) as Record<string, unknown>;
    const kind = String(parsed.kind ?? "unknown");
    countsByKind[kind] = (countsByKind[kind] ?? 0) + 1;
    if (row.outcome === "committed") committed++;
    else rejected++;

    const line = JSON.stringify({
      seq: row.seq,
      actor: row.actor,
      actor_kind: row.actor_kind,
      actor_label: row.actor_label,
      profile: row.profile,
      entity_version: row.entity_version,
      event: stableJson(parsed),
      from_version: row.from_version,
      to_version: row.to_version,
      outcome: row.outcome,
      reason: row.reason,
    });
    hash.update(line);
    hash.update("\n");
  }

  return {
    total: rows.length,
    committed,
    rejected,
    minSeq: rows[0]?.seq ?? null,
    maxSeq: rows[rows.length - 1]?.seq ?? null,
    canonicalSha256: hash.digest("hex"),
    countsByKind,
  };
}

/**
 * Rebuilds `projects`, `tags`, `series`, `tasks`, `task_dependencies`, and `purged_tasks`
 * strictly from migrated `op_log` rows (ADR-0011 replay invariant). Caller must hold
 * an open write transaction with `domain_write_allowed() = 1`.
 */
export function rebuildProjectionsFromOpLog(db: Database) {
  const rows = db
    .query<RawOpLogRow, []>(
      `SELECT seq, actor, actor_kind, actor_label, profile, entity_version, event,
         from_version, to_version, outcome, reason
       FROM op_log ORDER BY seq`,
    )
    .all();

  const upsertProject = db.prepare(
    `INSERT INTO projects(id, profile_id, name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       updated_at = excluded.updated_at
     WHERE projects.profile_id = excluded.profile_id`,
  );
  const upsertTag = db.prepare(
    `INSERT INTO tags(id, profile_id, name)
     VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name
     WHERE tags.profile_id = excluded.profile_id`,
  );
  const upsertSeries = db.prepare(
    `INSERT INTO series(id, profile_id, payload)
     VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET payload = excluded.payload
     WHERE series.profile_id = excluded.profile_id`,
  );
  const deleteSeries = db.prepare(
    "DELETE FROM series WHERE id = ? AND profile_id = ?",
  );
  const insertTask = db.prepare(
    `INSERT INTO tasks(id, profile_id, payload)
     VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       profile_id = excluded.profile_id,
       payload = excluded.payload`,
  );
  const deleteTask = db.prepare("DELETE FROM tasks WHERE id = ?");
  const insertEdge = db.prepare(
    "INSERT INTO task_dependencies(profile_id, dependent_id, blocker_id) VALUES (?, ?, ?)",
  );
  const deleteEdge = db.prepare(
    "DELETE FROM task_dependencies WHERE profile_id = ? AND dependent_id = ? AND blocker_id = ?",
  );
  const deleteIncidentEdges = db.prepare(
    "DELETE FROM task_dependencies WHERE dependent_id = ? OR blocker_id = ?",
  );
  const bumpTaskVersion = db.prepare(
    "UPDATE tasks SET payload = json_set(payload, '$.version', ?, '$.updated_at', ?) WHERE id = ?",
  );
  const insertPurged = db.prepare(
    "INSERT INTO purged_tasks(id) VALUES (?) ON CONFLICT DO NOTHING",
  );

  try {
    for (const row of rows) {
      const parsedEvent = JSON.parse(row.event) as Record<string, unknown>;
      const entry = decodeEntry({
        seq: row.seq,
        actor: row.actor,
        actor_kind: row.actor_kind,
        ...(row.actor_label === null ? {} : { actor_label: row.actor_label }),
        profile: row.profile,
        event: parsedEvent,
        from_version: row.from_version,
        to_version: row.to_version,
        outcome: row.outcome,
        reason: row.reason,
      });

      if (entry.event.entity_version !== row.entity_version) {
        throw new MigrationRefusal(
          "verification_failed",
          `op_log seq=${row.seq} entity_version mismatch (${row.entity_version} vs ${entry.event.entity_version})`,
          1,
        );
      }

      if (entry.outcome !== "committed") continue;
      const event = entry.event;

      if (event.kind === "TaskPurged") {
        deleteIncidentEdges.run(event.task_id, event.task_id);
        deleteTask.run(event.task_id);
        insertPurged.run(event.task_id);
        continue;
      }

      if (!Schema.is(Event)(event) && event.kind !== "TaskHistoryRedacted") {
        continue;
      }

      if (
        event.kind === "TaskHistoryRedacted" &&
        event.original_kind === "TaskPurged"
      ) {
        for (const id of event.task_ids) {
          insertPurged.run(id);
        }
      }

      if (entry.profile === null) {
        throw new MigrationRefusal(
          "verification_failed",
          `Committed task/redacted event at seq=${entry.seq} has null profile`,
          1,
        );
      }
      const profile = entry.profile;
      const resolved =
        event.kind === "TaskHistoryRedacted"
          ? event.replay
          : eventFacts(event, profile);

      for (const project of resolved.projects ?? []) {
        if (!isProjectId(project.id) || project.profile_id !== profile) {
          throw new MigrationRefusal(
            "verification_failed",
            `Invalid project scope at seq=${entry.seq}`,
            1,
          );
        }
        upsertProject.run(
          project.id,
          project.profile_id,
          project.name,
          project.created_at,
          project.updated_at,
        );
      }

      for (const tag of resolved.tags ?? []) {
        if (tag.profile_id !== profile) {
          throw new MigrationRefusal(
            "verification_failed",
            `Invalid tag scope at seq=${entry.seq}`,
            1,
          );
        }
        upsertTag.run(tag.id, tag.profile_id, tag.name);
      }

      const redactedIds =
        event.kind === "TaskHistoryRedacted"
          ? new Set<string>(event.task_ids)
          : undefined;
      const keepEdge = (edge: {
        readonly dependent_id: string;
        readonly blocker_id: string;
      }) =>
        !redactedIds ||
        (!redactedIds.has(edge.dependent_id) &&
          !redactedIds.has(edge.blocker_id));

      for (const edge of resolved.dependencies?.removed ?? []) {
        if (!keepEdge(edge)) continue;
        deleteEdge.run(edge.profile_id, edge.dependent_id, edge.blocker_id);
      }

      if (
        event.kind === "TaskCreated" ||
        event.kind === "TaskEdited" ||
        event.kind === "TaskReverted" ||
        event.kind === "TaskHistoryRedacted"
      ) {
        for (const change of seriesChanges(event)) {
          if (change.after) {
            if (
              upsertSeries.run(
                change.after.id,
                profile,
                JSON.stringify(change.after),
              ).changes !== 1
            ) {
              throw new MigrationRefusal(
                "verification_failed",
                `Series upsert failed for ${change.after.id} at seq=${entry.seq}`,
                1,
              );
            }
          } else if (change.before) {
            deleteSeries.run(change.before.id, profile);
          }
        }
      }

      for (const change of resolved.tasks ?? []) {
        if (change.after) {
          const live: Task = liveTask(change.after);
          insertTask.run(live.id, live.profile_id, JSON.stringify(live));
        } else if (change.before) {
          deleteTask.run(change.before.id);
        }
      }

      for (const edge of resolved.dependencies?.added ?? []) {
        if (!keepEdge(edge)) continue;
        insertEdge.run(edge.profile_id, edge.dependent_id, edge.blocker_id);
      }

      for (const v of resolved.dependencies?.versions ?? []) {
        const res = bumpTaskVersion.run(v.to_version, v.updated_at, v.id);
        if (res.changes !== 1 && event.kind !== "TaskHistoryRedacted") {
          throw new MigrationRefusal(
            "verification_failed",
            `Expected task ${v.id} version bump at seq=${entry.seq}, updated ${res.changes} rows`,
            1,
          );
        }
      }
    }
  } finally {
    upsertProject.finalize();
    upsertTag.finalize();
    upsertSeries.finalize();
    deleteSeries.finalize();
    insertTask.finalize();
    deleteTask.finalize();
    insertEdge.finalize();
    deleteEdge.finalize();
    deleteIncidentEdges.finalize();
    bumpTaskVersion.finalize();
    insertPurged.finalize();
  }
}

import type { ProfileId, Task, TaskId } from "@todo/domain";
import { Schema } from "effect";
import {
  materializeDependencies,
  readDependencyRows,
} from "../projection/dependencies.ts";
import {
  materializeProjects,
  materializeTags,
  readProjectRows,
  readTagRows,
} from "../projection/task-definitions.ts";
import {
  decodeVisibleTaskPayload,
  readProfileTaskPayloadRows,
  type TaskPayloadRow,
} from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import {
  buildSnapshot,
  freezeTask,
  type ProfileCounts,
  type ProfileSnapshot,
  type ProfileSnapshotCache,
  type StoreReadHeader,
  snapshotCacheForLease,
} from "./profile-snapshot-cache.ts";

export const MAX_DELTA_OPS = 16;

const countSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const decodeHeader = Schema.decodeUnknownSync(
  Schema.Struct({
    internal_generation: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
    generation: Schema.NonEmptyString,
    seq: countSchema,
    user_version: Schema.Int,
    data_version: Schema.Int,
    purged_count: countSchema,
  }),
);
const decodeCounts = Schema.decodeUnknownSync(
  Schema.Struct({
    open_task_count: countSchema,
    inbox_task_count: countSchema,
    visible_task_count: countSchema,
  }),
);
const decodeOpRow = Schema.decodeUnknownSync(
  Schema.Struct({
    seq: countSchema,
    profile: Schema.NullOr(Schema.String),
    kind: Schema.NullOr(Schema.String),
    is_copy: Schema.Int,
  }),
);
const decodeHistoryKeyRow = Schema.decodeUnknownSync(
  Schema.Struct({
    profile: Schema.String,
    task_id: Schema.String,
  }),
);

const SINGLE_PROFILE_TASK_DELTA_KINDS = new Set([
  "TaskCreated",
  "TaskEdited",
  "TaskCompleted",
  "TaskCancelled",
  "TaskReopened",
  "TaskDeleted",
  "AttachmentAdded",
  "AttachmentRemoved",
  "DependencyAdded",
  "DependencyRemoved",
]);

const DEFINITION_REFRESH_KINDS = new Set(["TaskCreated", "TaskEdited"]);
const DEPENDENCY_REFRESH_KINDS = new Set([
  "TaskCreated",
  "TaskDeleted",
  "DependencyAdded",
  "DependencyRemoved",
]);
const NO_TASK_IMPACT_KINDS = new Set(["ReminderFired", "AuthChanged"]);
const CACHE_CLEAR_KINDS = new Set([
  "TaskPurged",
  "TaskHistoryRedacted",
  "ProfileDeleted",
  "DatabaseRestored",
]);

function compareBinary(a: string, b: string): number {
  if (a === b) return 0;
  const minLen = Math.min(a.length, b.length);
  for (let i = 0; i < minLen; i++) {
    const ca = a.charCodeAt(i);
    const cb = b.charCodeAt(i);
    if (ca >= 0xd800 || cb >= 0xd800) {
      return Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
    }
    if (ca !== cb) return ca - cb;
  }
  return a.length - b.length;
}

export function readStoreHeader(reader: ReadLease): StoreReadHeader {
  const [row] = reader.all(
    `SELECT
       s.generation AS internal_generation,
       s.public_generation AS generation,
       coalesce((SELECT max(seq) FROM op_log), 0) AS seq,
       (SELECT user_version FROM pragma_user_version()) AS user_version,
       (SELECT data_version FROM pragma_data_version()) AS data_version,
       (SELECT count(*) FROM purged_tasks) AS purged_count
     FROM store_state s WHERE s.singleton = 1`,
  );
  const parsed = decodeHeader(row);
  return {
    internalGeneration: parsed.internal_generation,
    publicGeneration: parsed.generation,
    seq: parsed.seq,
    userVersion: parsed.user_version,
    dataVersion: parsed.data_version,
    purgedCount: parsed.purged_count,
  };
}

export function readProfileCountsFromSql(
  reader: ReadLease,
  profileId: ProfileId,
): ProfileCounts {
  const [row] = reader.all(
    `SELECT
       count(*) FILTER (WHERE json_extract(payload, '$.status') = 'open') AS open_task_count,
       count(*) FILTER (WHERE json_extract(payload, '$.status') = 'open'
         AND json_extract(payload, '$.due_at') IS NULL
         AND json_extract(payload, '$.scheduled_at') IS NULL) AS inbox_task_count,
       count(*) AS visible_task_count
     FROM tasks WHERE profile_id = ? AND json_extract(payload, '$.deleted_at') IS NULL`,
    profileId,
  );
  return decodeCounts(row);
}

function loadProfileSnapshotFull(
  reader: ReadLease,
  profileId: ProfileId,
  header: StoreReadHeader,
  localWriteCount: number,
): ProfileSnapshot {
  const payloadRows = readProfileTaskPayloadRows(reader, profileId);
  const tasks: Task[] = [];
  const tasksById = new Map<TaskId, Task>();
  const rawTaskJsonById = new Map<TaskId, string>();
  for (let i = 0; i < payloadRows.length; i++) {
    const row = payloadRows[i];
    if (!row) continue;
    const task = decodeVisibleTaskPayload(row.payload, row);
    if (task !== null) {
      const frozen = freezeTask(task);
      tasks.push(frozen);
      tasksById.set(frozen.id, frozen);
      rawTaskJsonById.set(frozen.id, row.payload);
    }
  }
  const projects = materializeProjects(readProjectRows(reader, profileId));
  const tags = materializeTags(readTagRows(reader, profileId));
  const dependencies = materializeDependencies(
    readDependencyRows(reader, profileId),
  );
  return buildSnapshot({
    profileId,
    header,
    localWriteCount,
    tasks,
    tasksById,
    rawTaskJsonById,
    projects,
    tags,
    dependencies,
  });
}

function tryDeltaUpdateSnapshot(
  reader: ReadLease,
  cache: ProfileSnapshotCache,
  entry: ProfileSnapshot,
  header: StoreReadHeader,
): ProfileSnapshot | undefined {
  const opRows = reader.all(
    `SELECT
       seq,
       profile,
       json_extract(event, '$.kind') AS kind,
       json_extract(event, '$.copied_from') IS NOT NULL AS is_copy
     FROM op_log
     WHERE seq > ? AND outcome = 'committed'
     ORDER BY seq ASC
     LIMIT ?`,
    entry.seq,
    MAX_DELTA_OPS + 1,
  );

  const localWriteCount = cache.localWriteCount();

  if (opRows.length === 0) {
    // Only rejected attempts or non-domain WAL metadata changes occurred.
    const refreshed = buildSnapshot({
      profileId: entry.profileId,
      header,
      localWriteCount,
      tasks: entry.tasks,
      tasksById: entry.tasksById,
      rawTaskJsonById: entry.rawTaskJsonById,
      projects: entry.projects,
      tags: entry.tags,
      dependencies: entry.dependencies,
    });
    cache.set(entry.profileId, refreshed);
    return refreshed;
  }

  if (opRows.length > MAX_DELTA_OPS) return undefined;

  const targetSeqs: number[] = [];
  let refreshDefinitions = false;
  let refreshDependencies = false;

  for (let i = 0; i < opRows.length; i++) {
    const op = decodeOpRow(opRows[i]);
    if (op.kind === null || CACHE_CLEAR_KINDS.has(op.kind)) {
      cache.clear();
      return undefined;
    }
    if (op.is_copy !== 0) return undefined;
    if (NO_TASK_IMPACT_KINDS.has(op.kind)) continue;
    if (op.profile === null || !SINGLE_PROFILE_TASK_DELTA_KINDS.has(op.kind)) {
      return undefined;
    }
    if (op.profile === entry.profileId) {
      targetSeqs.push(op.seq);
      if (DEFINITION_REFRESH_KINDS.has(op.kind)) refreshDefinitions = true;
      if (DEPENDENCY_REFRESH_KINDS.has(op.kind)) refreshDependencies = true;
    }
  }

  if (targetSeqs.length === 0) {
    const carried = buildSnapshot({
      profileId: entry.profileId,
      header,
      localWriteCount,
      tasks: entry.tasks,
      tasksById: entry.tasksById,
      rawTaskJsonById: entry.rawTaskJsonById,
      projects: entry.projects,
      tags: entry.tags,
      dependencies: entry.dependencies,
    });
    cache.set(entry.profileId, carried);
    return carried;
  }

  const seqPlaceholders = targetSeqs.map(() => "?").join(", ");
  const historyRows = reader.all(
    `SELECT DISTINCT profile, task_id
     FROM task_history
     WHERE seq IN (${seqPlaceholders})`,
    ...targetSeqs,
  );
  if (historyRows.length === 0) return undefined;

  const affectedIds: TaskId[] = [];
  for (let i = 0; i < historyRows.length; i++) {
    const decoded = decodeHistoryKeyRow(historyRows[i]);
    if (decoded.profile !== entry.profileId) return undefined;
    affectedIds.push(decoded.task_id as TaskId);
  }

  const nextTasksById = new Map(entry.tasksById);
  const nextRawById = new Map(entry.rawTaskJsonById);
  for (let i = 0; i < affectedIds.length; i++) {
    const id = affectedIds[i];
    if (id === undefined) continue;
    nextTasksById.delete(id);
    nextRawById.delete(id);
  }

  const idPlaceholders = affectedIds.map(() => "?").join(", ");
  const updatedRows = reader.all(
    `SELECT id, payload FROM tasks
     WHERE profile_id = ? AND id IN (${idPlaceholders})`,
    entry.profileId,
    ...affectedIds,
  ) as readonly TaskPayloadRow[];

  for (let i = 0; i < updatedRows.length; i++) {
    const row = updatedRows[i];
    if (!row) continue;
    const task = decodeVisibleTaskPayload(row.payload, row);
    if (task !== null) {
      const frozen = freezeTask(task);
      nextTasksById.set(frozen.id, frozen);
      nextRawById.set(frozen.id, row.payload);
    }
  }

  const sortedTasks = Array.from(nextTasksById.values()).sort((a, b) =>
    compareBinary(a.id, b.id),
  );
  const projects = refreshDefinitions
    ? materializeProjects(readProjectRows(reader, entry.profileId))
    : entry.projects;
  const tags = refreshDefinitions
    ? materializeTags(readTagRows(reader, entry.profileId))
    : entry.tags;
  const dependencies = refreshDependencies
    ? materializeDependencies(readDependencyRows(reader, entry.profileId))
    : entry.dependencies;

  const updated = buildSnapshot({
    profileId: entry.profileId,
    header,
    localWriteCount,
    tasks: sortedTasks,
    tasksById: nextTasksById,
    rawTaskJsonById: nextRawById,
    projects,
    tags,
    dependencies,
  });
  cache.set(entry.profileId, updated);
  return updated;
}

export function readProfileSnapshot(
  reader: ReadLease,
  profileId: ProfileId,
  existingHeader?: StoreReadHeader,
): ProfileSnapshot {
  const header = existingHeader ?? readStoreHeader(reader);
  const cache = snapshotCacheForLease(reader);
  if (!cache) {
    return loadProfileSnapshotFull(reader, profileId, header, 0);
  }

  cache.validateGlobalHeader(header);

  const entry = cache.peek(profileId);
  if (entry !== undefined) {
    if (
      entry.internalGeneration !== header.internalGeneration ||
      entry.publicGeneration !== header.publicGeneration ||
      entry.userVersion !== header.userVersion ||
      entry.purgedCount !== header.purgedCount ||
      header.seq < entry.seq
    ) {
      cache.clear();
    } else if (
      entry.dataVersion !== header.dataVersion &&
      entry.localWriteCount === cache.localWriteCount()
    ) {
      // External SQLite connection wrote to the database without this Store's writer.
      cache.clear();
    } else if (
      entry.dataVersion === header.dataVersion &&
      entry.seq === header.seq
    ) {
      cache.touch(profileId);
      return entry;
    } else {
      const delta = tryDeltaUpdateSnapshot(reader, cache, entry, header);
      if (delta !== undefined) return delta;
    }
  }

  const loaded = loadProfileSnapshotFull(
    reader,
    profileId,
    header,
    cache.localWriteCount(),
  );
  cache.set(profileId, loaded);
  return loaded;
}

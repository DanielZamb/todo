import type {
  DependencyEdge,
  ProfileId,
  Project,
  Tag,
  Task,
  TaskId,
} from "@todo/domain";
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
  decodeTrustedTaskPayload,
  markMaterializedTasks,
  readProfileTaskPayloadRows,
  type TaskPayloadRow,
} from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

export const DEFAULT_MAX_CACHED_PROFILES = 8;
export const DEFAULT_MAX_CACHED_BYTES = 96 * 1024 * 1024;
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

export type StoreReadHeader = {
  readonly internalGeneration: number;
  readonly publicGeneration: string;
  readonly seq: number;
  readonly userVersion: number;
  readonly dataVersion: number;
  readonly purgedCount: number;
};

export type ProfileCounts = {
  readonly open_task_count: number;
  readonly inbox_task_count: number;
  readonly visible_task_count: number;
};

export type ProfileSnapshot = {
  readonly profileId: ProfileId;
  readonly internalGeneration: number;
  readonly publicGeneration: string;
  readonly userVersion: number;
  readonly dataVersion: number;
  readonly purgedCount: number;
  readonly localWriteCount: number;
  readonly seq: number;
  readonly tasks: readonly Task[];
  readonly tasksById: ReadonlyMap<TaskId, Task>;
  readonly rawTaskJsonById: ReadonlyMap<TaskId, string>;
  readonly projects: readonly Project[];
  readonly tags: readonly Tag[];
  readonly dependencies: readonly DependencyEdge[];
  readonly counts: ProfileCounts;
  readonly estimatedBytes: number;
};

export type ProfileSnapshotCacheStats = {
  readonly size: number;
  readonly totalBytes: number;
  readonly profileIds: readonly ProfileId[];
  readonly localWriteCount: number;
  readonly maxProfiles: number;
  readonly maxBytes: number;
};

export interface ProfileSnapshotCache {
  readonly peek: (profileId: ProfileId) => ProfileSnapshot | undefined;
  readonly getValidExact: (
    profileId: ProfileId,
    header: StoreReadHeader,
  ) => ProfileSnapshot | undefined;
  readonly touch: (profileId: ProfileId) => void;
  readonly set: (profileId: ProfileId, snapshot: ProfileSnapshot) => void;
  readonly validateGlobalHeader: (header: StoreReadHeader) => void;
  readonly clear: () => void;
  readonly noteLocalWrite: () => void;
  readonly localWriteCount: () => number;
  readonly stats: () => ProfileSnapshotCacheStats;
  readonly containsPlaintext: (needle: string) => boolean;
}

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

function freezeTask(task: Task): Task {
  if (Object.isFrozen(task)) return task;
  Object.freeze(task.tags);
  if (task.occurrence !== null) Object.freeze(task.occurrence);
  if (task.due_at !== null) Object.freeze(task.due_at);
  if (task.scheduled_at !== null) Object.freeze(task.scheduled_at);
  if (task.attachments !== undefined) {
    for (let i = 0; i < task.attachments.length; i++) {
      const item = task.attachments[i];
      if (item !== undefined) Object.freeze(item);
    }
    Object.freeze(task.attachments);
  }
  return Object.freeze(task);
}

function freezeItems<A extends object>(items: readonly A[]): readonly A[] {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item !== undefined && !Object.isFrozen(item)) Object.freeze(item);
  }
  return Object.freeze(items);
}

export function countProfileTasks(tasks: readonly Task[]): ProfileCounts {
  let open_task_count = 0;
  let inbox_task_count = 0;
  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i];
    if (task !== undefined && task.status === "open") {
      open_task_count++;
      if (task.due_at === null && task.scheduled_at === null) {
        inbox_task_count++;
      }
    }
  }
  return Object.freeze({
    open_task_count,
    inbox_task_count,
    visible_task_count: tasks.length,
  });
}

function estimateSnapshotBytes(
  rawTaskJsonById: ReadonlyMap<TaskId, string>,
  tasks: readonly Task[],
  projects: readonly Project[],
  tags: readonly Tag[],
  dependencies: readonly DependencyEdge[],
): number {
  let rawBytes = 0;
  for (const raw of rawTaskJsonById.values()) {
    rawBytes += Buffer.byteLength(raw, "utf8");
  }
  return (
    rawBytes +
    tasks.length * 512 +
    (projects.length + tags.length + dependencies.length) * 128
  );
}

function buildSnapshot(args: {
  readonly profileId: ProfileId;
  readonly header: StoreReadHeader;
  readonly localWriteCount: number;
  readonly tasks: readonly Task[];
  readonly tasksById: ReadonlyMap<TaskId, Task>;
  readonly rawTaskJsonById: ReadonlyMap<TaskId, string>;
  readonly projects: readonly Project[];
  readonly tags: readonly Tag[];
  readonly dependencies: readonly DependencyEdge[];
}): ProfileSnapshot {
  const frozenTasks = markMaterializedTasks(args.tasks);
  const frozenProjects = freezeItems(args.projects);
  const frozenTags = freezeItems(args.tags);
  const frozenDependencies = freezeItems(args.dependencies);
  const counts = countProfileTasks(frozenTasks);
  return Object.freeze({
    profileId: args.profileId,
    internalGeneration: args.header.internalGeneration,
    publicGeneration: args.header.publicGeneration,
    userVersion: args.header.userVersion,
    dataVersion: args.header.dataVersion,
    purgedCount: args.header.purgedCount,
    localWriteCount: args.localWriteCount,
    seq: args.header.seq,
    tasks: frozenTasks,
    tasksById: args.tasksById,
    rawTaskJsonById: args.rawTaskJsonById,
    projects: frozenProjects,
    tags: frozenTags,
    dependencies: frozenDependencies,
    counts,
    estimatedBytes: estimateSnapshotBytes(
      args.rawTaskJsonById,
      frozenTasks,
      frozenProjects,
      frozenTags,
      frozenDependencies,
    ),
  });
}

export function createProfileSnapshotCache(options?: {
  readonly maxProfiles?: number;
  readonly maxBytes?: number;
}): ProfileSnapshotCache {
  const maxProfiles = options?.maxProfiles ?? DEFAULT_MAX_CACHED_PROFILES;
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_CACHED_BYTES;
  const entries = new Map<ProfileId, ProfileSnapshot>();
  let totalBytes = 0;
  let localWrites = 0;
  let lastHeader: StoreReadHeader | undefined;
  let lastHeaderLocalWrites = 0;

  const evictOldest = () => {
    const oldestKey = entries.keys().next().value;
    if (oldestKey === undefined) return false;
    const removed = entries.get(oldestKey);
    entries.delete(oldestKey);
    if (removed) totalBytes -= removed.estimatedBytes;
    return true;
  };

  const clear = () => {
    entries.clear();
    totalBytes = 0;
    lastHeader = undefined;
  };

  const validateGlobalHeader = (header: StoreReadHeader) => {
    if (lastHeader !== undefined) {
      if (
        lastHeader.internalGeneration !== header.internalGeneration ||
        lastHeader.publicGeneration !== header.publicGeneration ||
        lastHeader.userVersion !== header.userVersion ||
        lastHeader.purgedCount !== header.purgedCount ||
        header.seq < lastHeader.seq ||
        (lastHeader.dataVersion !== header.dataVersion &&
          lastHeaderLocalWrites === localWrites)
      ) {
        clear();
      }
    }
    lastHeader = header;
    lastHeaderLocalWrites = localWrites;
  };

  return {
    peek: (profileId) => entries.get(profileId),
    getValidExact(profileId, header) {
      validateGlobalHeader(header);
      const entry = entries.get(profileId);
      if (!entry) return undefined;
      if (
        entry.internalGeneration !== header.internalGeneration ||
        entry.publicGeneration !== header.publicGeneration ||
        entry.userVersion !== header.userVersion ||
        entry.purgedCount !== header.purgedCount ||
        header.seq < entry.seq
      ) {
        clear();
        return undefined;
      }
      if (entry.dataVersion !== header.dataVersion) {
        if (entry.localWriteCount === localWrites) clear();
        return undefined;
      }
      if (entry.seq !== header.seq) return undefined;
      entries.delete(profileId);
      entries.set(profileId, entry);
      return entry;
    },
    touch(profileId) {
      const existing = entries.get(profileId);
      if (!existing) return;
      entries.delete(profileId);
      entries.set(profileId, existing);
    },
    set(profileId, snapshot) {
      const prev = entries.get(profileId);
      if (prev) {
        entries.delete(profileId);
        totalBytes -= prev.estimatedBytes;
      }
      if (maxProfiles <= 0 || snapshot.estimatedBytes > maxBytes) return;
      while (
        entries.size >= maxProfiles ||
        totalBytes + snapshot.estimatedBytes > maxBytes
      ) {
        if (!evictOldest()) break;
      }
      entries.set(profileId, snapshot);
      totalBytes += snapshot.estimatedBytes;
    },
    validateGlobalHeader,
    clear,
    noteLocalWrite() {
      localWrites++;
    },
    localWriteCount: () => localWrites,
    stats: () => ({
      size: entries.size,
      totalBytes,
      profileIds: Array.from(entries.keys()),
      localWriteCount: localWrites,
      maxProfiles,
      maxBytes,
    }),
    containsPlaintext(needle) {
      if (needle.length === 0) return false;
      for (const entry of entries.values()) {
        for (const raw of entry.rawTaskJsonById.values()) {
          if (raw.includes(needle)) return true;
        }
        for (let i = 0; i < entry.tasks.length; i++) {
          const task = entry.tasks[i];
          if (!task) continue;
          if (
            task.title.includes(needle) ||
            (task.description?.includes(needle) ?? false)
          ) {
            return true;
          }
        }
      }
      return false;
    },
  };
}

const storeCaches = new WeakMap<object, ProfileSnapshotCache>();
const leaseCaches = new WeakMap<object, ProfileSnapshotCache>();

export function bindStoreSnapshotCache(
  store: object,
  cache: ProfileSnapshotCache,
) {
  storeCaches.set(store, cache);
}

export function snapshotCacheForStore(
  store: object,
): ProfileSnapshotCache | undefined {
  return storeCaches.get(store);
}

export function clearStoreSnapshotCache(store: object) {
  storeCaches.get(store)?.clear();
}

export function noteStoreLocalWrite(store: object) {
  storeCaches.get(store)?.noteLocalWrite();
}

export function disposeStoreSnapshotCache(store: object) {
  const cache = storeCaches.get(store);
  if (cache) {
    cache.clear();
    storeCaches.delete(store);
  }
}

export function bindLeaseSnapshotCache(
  lease: object,
  cache: ProfileSnapshotCache,
) {
  leaseCaches.set(lease, cache);
}

export function unbindLeaseSnapshotCache(lease: object) {
  leaseCaches.delete(lease);
}

export function snapshotCacheForLease(
  lease: object,
): ProfileSnapshotCache | undefined {
  return leaseCaches.get(lease);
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
    const task = decodeTrustedTaskPayload(row.payload, row);
    if (task.deleted_at === null) {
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
    const task = decodeTrustedTaskPayload(row.payload, row);
    if (task.deleted_at === null) {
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

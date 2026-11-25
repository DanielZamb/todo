import type {
  DependencyEdge,
  ProfileId,
  Project,
  Tag,
  Task,
  TaskId,
} from "@todo/domain";
import { markMaterializedTasks } from "../projection/tasks.ts";

export const DEFAULT_MAX_CACHED_PROFILES = 8;
export const DEFAULT_MAX_CACHED_BYTES = 96 * 1024 * 1024;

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

export function freezeTask(task: Task): Task {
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

export function buildSnapshot(args: {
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

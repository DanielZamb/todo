import {
  legacySeriesPrefix,
  type ProjectId,
  type Series,
  SeriesId,
  type TagId,
  type TaskDetails,
  TaskId,
  type Version,
} from "@todo/domain";
import {
  Event,
  eventFacts,
  HistoricalTask,
  type OpLogEntry,
  seriesChanges,
  type TaskHistoryRedacted,
} from "@todo/domain/history";
import { Schema } from "effect";
import { allHistory } from "../queries/task-history.ts";
import type { WriteLease } from "../sqlite/transactions.ts";

const emptyDependencies = { added: [], removed: [], versions: [] } as const;
const isDomainEvent = Schema.is(Event);
const isHistoricalTask = Schema.is(HistoricalTask);
const taskReference = Schema.is(Schema.Struct({ id: TaskId }));

const SELECT_DELETE_CHUNK = 400;
const DEPENDENCY_DELETE_CHUNK = 200;

export function chunksOf<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    result.push(items.slice(i, i + size));
  return result;
}

export function insertPurgedTasks(
  writer: WriteLease,
  ids: readonly TaskId[],
): number {
  let changes = 0;
  for (const chunk of chunksOf(ids, SELECT_DELETE_CHUNK)) {
    const values = Array.from({ length: chunk.length }, () => "(?)").join(",");
    changes += writer.run(
      `INSERT INTO purged_tasks (id) VALUES ${values} ON CONFLICT DO NOTHING`,
      ...chunk,
    ).changes;
  }
  return changes;
}

function deleteById(
  writer: WriteLease,
  table: "series" | "projects" | "tags",
  ids: Iterable<string>,
) {
  for (const chunk of chunksOf([...ids], SELECT_DELETE_CHUNK)) {
    writer.run(
      `DELETE FROM ${table} WHERE id IN (${placeholders(chunk.length)})`,
      ...chunk,
    );
  }
}

function facts(
  { event, profile }: OpLogEntry,
  domainEvent: typeof Event.Type | null,
) {
  if (profile === null) return null;
  if (event.kind === "TaskHistoryRedacted") return event.replay;
  if (domainEvent === null) return null;
  return {
    ...eventFacts(domainEvent, profile),
    series:
      domainEvent.kind === "TaskCreated" ||
      domainEvent.kind === "TaskEdited" ||
      domainEvent.kind === "TaskReverted"
        ? seriesChanges(domainEvent)
        : [],
    versions: [],
    series_versions: [],
  };
}

function collectTaskReferences(
  value: unknown,
  targetSet: ReadonlySet<TaskId>,
  out: Set<TaskId>,
): void {
  if (Array.isArray(value)) {
    for (const entry of value) collectTaskReferences(entry, targetSet, out);
    return;
  }
  if (taskReference(value) && targetSet.has(value.id)) out.add(value.id);
}

function collectMentionedTargets(
  value: unknown,
  targetSet: ReadonlySet<TaskId>,
  out: Set<TaskId>,
): void {
  if (Array.isArray(value)) {
    for (const entry of value) collectMentionedTargets(entry, targetSet, out);
    return;
  }
  if (value === null || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  if (
    typeof record.id === "string" &&
    targetSet.has(record.id as TaskId) &&
    isHistoricalTask(value)
  ) {
    out.add(record.id as TaskId);
  }
  for (const [key, field] of Object.entries(record)) {
    if (
      (key === "task_id" || key === "dependent_id" || key === "blocker_id") &&
      typeof field === "string" &&
      targetSet.has(field as TaskId)
    ) {
      out.add(field as TaskId);
    } else if (key === "path" && Array.isArray(field)) {
      for (const entry of field) {
        if (typeof entry === "string" && targetSet.has(entry as TaskId))
          out.add(entry as TaskId);
      }
    } else if (
      key === "task" ||
      key === "before" ||
      key === "after" ||
      key === "next_occurrences"
    ) {
      collectTaskReferences(field, targetSet, out);
    }
    collectMentionedTargets(field, targetSet, out);
  }
}

function maximum<Id extends string>(
  versions: Map<Id, Version>,
  id: Id,
  version: Version,
) {
  if ((versions.get(id) ?? 0) < version) versions.set(id, version);
}

function addOwner<K, V>(map: Map<K, Set<V>>, key: K, owner: V) {
  let owners = map.get(key);
  if (!owners) {
    owners = new Set();
    map.set(key, owners);
  }
  owners.add(owner);
}

function placeholders(count: number) {
  return Array.from({ length: count }, () => "?").join(",");
}

export function redactHistoryMany(
  writer: WriteLease,
  ids: readonly TaskId[],
  queue?: (task: HistoricalTask) => void,
): boolean {
  if (ids.length === 0) return false;
  const orderedIds: TaskId[] = [];
  const orderIndex = new Map<TaskId, number>();
  for (const id of ids) {
    if (!orderIndex.has(id)) {
      orderIndex.set(id, orderedIds.length);
      orderedIds.push(id);
    }
  }
  const targetSet: ReadonlySet<TaskId> = new Set(orderedIds);

  const rawEntries = allHistory(writer);
  const entries = rawEntries.map((entry) => {
    const domainEvent = isDomainEvent(entry.event) ? entry.event : null;
    return {
      entry,
      domainEvent,
      value: facts(entry, domainEvent),
    };
  });

  const targetTasksById = new Map<TaskId, HistoricalTask[]>();
  const targetTasks: HistoricalTask[] = [];
  const retainedTasks: HistoricalTask[] = [];
  const allSeries: Series[] = [];
  const entryTargetIds = new Map<number, Set<TaskId>>();

  for (let i = 0; i < entries.length; i++) {
    const item = entries[i];
    const value = item?.value;
    if (!value) continue;
    if (value.tasks) {
      for (const { before, after } of value.tasks) {
        for (const task of [before, after]) {
          if (task === null) continue;
          if (targetSet.has(task.id)) {
            targetTasks.push(task);
            let list = targetTasksById.get(task.id);
            if (!list) {
              list = [];
              targetTasksById.set(task.id, list);
            }
            list.push(task);
            let set = entryTargetIds.get(i);
            if (!set) {
              set = new Set();
              entryTargetIds.set(i, set);
            }
            set.add(task.id);
          } else {
            retainedTasks.push(task);
          }
        }
      }
    }
    for (const { before, after } of value.series) {
      if (before !== null) allSeries.push(before);
      if (after !== null) allSeries.push(after);
    }
  }

  if (queue) {
    for (const id of orderedIds) {
      const list = targetTasksById.get(id);
      if (!list) continue;
      for (const task of list) queue(task);
    }
  }

  // M12-exact seriesIds initialization: only legacy prefixes actually present
  // in `op_log` plus occurrences/series on target-touching events, minus
  // any series referenced by surviving Tasks.
  const seriesIds = new Set<SeriesId>();
  const seriesOwners = new Map<SeriesId, Set<TaskId>>();
  for (const s of allSeries) {
    if (s.id.startsWith(legacySeriesPrefix)) {
      const suffix = s.id.slice(legacySeriesPrefix.length) as TaskId;
      if (targetSet.has(suffix)) {
        seriesIds.add(s.id);
        addOwner(seriesOwners, s.id, suffix);
      }
    }
  }
  for (const task of targetTasks) {
    if (task.occurrence) {
      seriesIds.add(task.occurrence.series_id);
      addOwner(seriesOwners, task.occurrence.series_id, task.id);
    }
  }
  for (const [entryIdx, owners] of entryTargetIds) {
    const sList = entries[entryIdx]?.value?.series;
    if (!sList) continue;
    for (const { before, after } of sList) {
      for (const s of [before, after]) {
        if (!s) continue;
        seriesIds.add(s.id);
        for (const owner of owners) addOwner(seriesOwners, s.id, owner);
      }
    }
  }
  for (const task of retainedTasks) {
    const legacy = SeriesId.make(`${legacySeriesPrefix}${task.id}`);
    seriesIds.delete(legacy);
    seriesOwners.delete(legacy);
    if (task.occurrence) {
      seriesIds.delete(task.occurrence.series_id);
      seriesOwners.delete(task.occurrence.series_id);
    }
  }

  const retainedSeriesTasks: TaskDetails[] = [];
  const erasedSeriesWithOwners: {
    readonly task: TaskDetails;
    readonly owners: ReadonlySet<TaskId>;
  }[] = [];
  for (const s of allSeries) {
    if (seriesIds.has(s.id)) {
      erasedSeriesWithOwners.push({
        task: s.task,
        owners: seriesOwners.get(s.id) ?? new Set(),
      });
    } else {
      retainedSeriesTasks.push(s.task);
    }
  }

  const projectsUsed = new Set<ProjectId | null>();
  const tagsUsed = new Set<TagId>();
  for (const task of retainedTasks) {
    projectsUsed.add(task.project_id);
    for (const tag of task.tags) tagsUsed.add(tag);
  }
  for (const task of retainedSeriesTasks) {
    projectsUsed.add(task.project_id);
    for (const tag of task.tags) tagsUsed.add(tag);
  }

  const erasedProjects = new Set<ProjectId>();
  const erasedTags = new Set<TagId>();
  const projectOwners = new Map<ProjectId, Set<TaskId>>();
  const tagOwners = new Map<TagId, Set<TaskId>>();
  for (const task of targetTasks) {
    if (task.project_id !== null && !projectsUsed.has(task.project_id)) {
      erasedProjects.add(task.project_id);
      addOwner(projectOwners, task.project_id, task.id);
    }
    for (const tag of task.tags) {
      if (!tagsUsed.has(tag)) {
        erasedTags.add(tag);
        addOwner(tagOwners, tag, task.id);
      }
    }
  }
  for (const { task, owners } of erasedSeriesWithOwners) {
    if (task.project_id !== null && !projectsUsed.has(task.project_id)) {
      erasedProjects.add(task.project_id);
      for (const owner of owners)
        addOwner(projectOwners, task.project_id, owner);
    }
    for (const tag of task.tags) {
      if (!tagsUsed.has(tag)) {
        erasedTags.add(tag);
        for (const owner of owners) addOwner(tagOwners, tag, owner);
      }
    }
  }

  let changed = false;
  const changedForId = new Set<TaskId>();

  for (const { entry, domainEvent, value } of entries) {
    const { event } = entry;
    const redactable =
      event.kind === "TaskHistoryRedacted" ||
      event.kind === "TaskAttemptRejected" ||
      event.kind === "ReminderFired"
        ? event
        : domainEvent;
    if (redactable === null) continue;
    const taskChanges = value?.tasks ?? [];
    const seriesChangesList = value?.series ?? [];
    const edgeChanges = value?.dependencies ?? emptyDependencies;
    const projects = value?.projects ?? [];
    const tags = value?.tags ?? [];
    const existingTaskIds =
      event.kind === "TaskHistoryRedacted" ? event.task_ids : [];
    const existingTaskIdSet = new Set<TaskId>(existingTaskIds);

    // Per-ID concernsTarget matching sequential redactHistory (excludes co-purged
    // IDs that merely shared an erased Project, Tag, or Series).
    const rowConcerns = new Set<TaskId>();
    for (const tid of existingTaskIds) {
      if (targetSet.has(tid)) rowConcerns.add(tid);
    }
    for (const { before, after } of taskChanges) {
      if (before && targetSet.has(before.id)) rowConcerns.add(before.id);
      if (after && targetSet.has(after.id)) rowConcerns.add(after.id);
    }
    for (const { dependent_id, blocker_id } of edgeChanges.added) {
      if (targetSet.has(dependent_id)) rowConcerns.add(dependent_id);
      if (targetSet.has(blocker_id)) rowConcerns.add(blocker_id);
    }
    for (const { dependent_id, blocker_id } of edgeChanges.removed) {
      if (targetSet.has(dependent_id)) rowConcerns.add(dependent_id);
      if (targetSet.has(blocker_id)) rowConcerns.add(blocker_id);
    }
    if (
      event.kind === "TaskAttemptRejected" ||
      event.kind === "ReminderFired"
    ) {
      collectMentionedTargets(event, targetSet, rowConcerns);
    }

    const removedSeriesIds: SeriesId[] = [];
    for (const { before, after } of seriesChangesList) {
      const seriesId = (after ?? before)?.id;
      if (seriesId !== undefined && seriesIds.has(seriesId)) {
        removedSeriesIds.push(seriesId);
      }
    }
    const removedProjectIds: ProjectId[] = [];
    if (erasedProjects.size > 0) {
      for (const { id } of projects) {
        if (erasedProjects.has(id)) removedProjectIds.push(id);
      }
    }
    const removedTagIds: TagId[] = [];
    if (erasedTags.size > 0) {
      for (const { id } of tags) {
        if (erasedTags.has(id)) removedTagIds.push(id);
      }
    }

    if (
      rowConcerns.size === 0 &&
      removedSeriesIds.length === 0 &&
      removedProjectIds.length === 0 &&
      removedTagIds.length === 0
    )
      continue;

    const versions = new Map(
      value?.versions.map(({ id, version }) => [id, version]),
    );
    const seriesVersions = new Map(
      value?.series_versions.map(({ id, version }) => [id, version]),
    );
    const rowTaskMax = new Map<TaskId, Version>();
    for (const { before, after } of taskChanges) {
      for (const task of [before, after]) {
        if (task && targetSet.has(task.id))
          maximum(rowTaskMax, task.id, task.row_version);
      }
    }
    if (rowTaskMax.size === 1) {
      for (const [tid, ver] of rowTaskMax) maximum(versions, tid, ver);
    } else if (rowTaskMax.size > 1) {
      const sorted = [...rowTaskMax.entries()].sort(
        (a, b) => (orderIndex.get(a[0]) ?? 0) - (orderIndex.get(b[0]) ?? 0),
      );
      for (const [tid, ver] of sorted) maximum(versions, tid, ver);
    }

    const rowSeriesMax = new Map<SeriesId, Version>();
    for (const { before, after } of seriesChangesList) {
      for (const s of [before, after]) {
        if (s && seriesIds.has(s.id))
          maximum(rowSeriesMax, s.id, s.row_version);
      }
    }
    if (rowSeriesMax.size === 1) {
      for (const [sid, ver] of rowSeriesMax) maximum(seriesVersions, sid, ver);
    } else if (rowSeriesMax.size > 1) {
      const earliestOwnerIndex = (sid: SeriesId) => {
        let best = Number.MAX_SAFE_INTEGER;
        for (const owner of seriesOwners.get(sid) ?? []) {
          const idx = orderIndex.get(owner) ?? Number.MAX_SAFE_INTEGER;
          if (idx < best) best = idx;
        }
        return best;
      };
      const sorted = [...rowSeriesMax.entries()].sort(
        (a, b) => earliestOwnerIndex(a[0]) - earliestOwnerIndex(b[0]),
      );
      for (const [sid, ver] of sorted) maximum(seriesVersions, sid, ver);
    }

    const addedConcerns: TaskId[] = [];
    for (const tid of rowConcerns) {
      if (!existingTaskIdSet.has(tid)) addedConcerns.push(tid);
    }
    if (
      event.kind === "TaskHistoryRedacted" &&
      addedConcerns.length === 0 &&
      rowTaskMax.size === 0 &&
      removedSeriesIds.length === 0 &&
      removedProjectIds.length === 0 &&
      removedTagIds.length === 0
    )
      continue;
    if (addedConcerns.length > 1) {
      addedConcerns.sort(
        (a, b) => (orderIndex.get(a) ?? 0) - (orderIndex.get(b) ?? 0),
      );
    }

    const replacement: TaskHistoryRedacted = {
      kind: "TaskHistoryRedacted",
      entity_version: 1,
      occurred_at: event.occurred_at,
      original_kind:
        redactable.kind === "TaskHistoryRedacted"
          ? redactable.original_kind
          : redactable.kind,
      attempted_kind:
        redactable.kind === "TaskHistoryRedacted" ||
        redactable.kind === "TaskAttemptRejected"
          ? redactable.attempted_kind
          : null,
      task_ids: [...existingTaskIds, ...addedConcerns],
      replay: {
        dependencies: edgeChanges,
        tasks: taskChanges.filter(
          ({ before, after }) =>
            !(before && targetSet.has(before.id)) &&
            !(after && targetSet.has(after.id)),
        ),
        series: seriesChangesList.filter(({ before, after }) => {
          const seriesId = (after ?? before)?.id;
          return seriesId === undefined || !seriesIds.has(seriesId);
        }),
        projects: projects.filter(({ id }) => !erasedProjects.has(id)),
        tags: tags.filter(({ id }) => !erasedTags.has(id)),
        versions: [...versions].map(([id, version]) => ({ id, version })),
        series_versions: [...seriesVersions].map(([id, version]) => ({
          id,
          version,
        })),
      },
    };
    if (JSON.stringify(event) === JSON.stringify(replacement)) continue;
    if (
      writer.run(
        "UPDATE op_log SET event = ?, entity_version = 1 WHERE seq = ?",
        JSON.stringify(replacement),
        entry.seq,
      ).changes !== 1
    )
      throw new Error("Purge lost its History row");
    changed = true;
    for (const tid of addedConcerns) changedForId.add(tid);
    for (const tid of rowTaskMax.keys()) changedForId.add(tid);
    for (const sid of removedSeriesIds) {
      for (const owner of seriesOwners.get(sid) ?? []) changedForId.add(owner);
    }
    for (const pid of removedProjectIds) {
      for (const owner of projectOwners.get(pid) ?? []) changedForId.add(owner);
    }
    for (const tid of removedTagIds) {
      for (const owner of tagOwners.get(tid) ?? []) changedForId.add(owner);
    }
  }

  for (const chunk of chunksOf(orderedIds, DEPENDENCY_DELETE_CHUNK)) {
    const ph = placeholders(chunk.length);
    writer.run(
      `DELETE FROM task_dependencies WHERE dependent_id IN (${ph}) OR blocker_id IN (${ph})`,
      ...chunk,
      ...chunk,
    );
  }
  for (const chunk of chunksOf(orderedIds, SELECT_DELETE_CHUNK)) {
    const ph = placeholders(chunk.length);
    const present = writer.all(
      `SELECT id FROM tasks WHERE id IN (${ph})`,
      ...chunk,
    ) as readonly { readonly id: TaskId }[];
    if (present.length > 0) {
      for (const row of present) changedForId.add(row.id);
      writer.run(`DELETE FROM tasks WHERE id IN (${ph})`, ...chunk);
      changed = true;
    }
  }
  deleteById(writer, "series", seriesIds);
  deleteById(writer, "projects", erasedProjects);
  deleteById(writer, "tags", erasedTags);
  insertPurgedTasks(
    writer,
    orderedIds.filter((id) => changedForId.has(id)),
  );
  return changed;
}

export function redactHistory(
  writer: WriteLease,
  id: TaskId,
  queue?: (task: HistoricalTask) => void,
) {
  return redactHistoryMany(writer, [id], queue);
}

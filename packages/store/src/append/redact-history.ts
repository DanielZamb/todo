import {
  legacySeriesPrefix,
  type ProjectId,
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

function facts({ event, profile }: OpLogEntry) {
  if (profile === null) return null;
  if (event.kind === "TaskHistoryRedacted") return event.replay;
  if (!Schema.is(Event)(event)) return null;
  return {
    ...eventFacts(event, profile),
    series:
      event.kind === "TaskCreated" ||
      event.kind === "TaskEdited" ||
      event.kind === "TaskReverted"
        ? seriesChanges(event)
        : [],
    versions: [],
    series_versions: [],
  };
}

function mentions(value: unknown, id: TaskId): boolean {
  if (Array.isArray(value)) return value.some((entry) => mentions(entry, id));
  if (value === null || typeof value !== "object") return false;
  if (Schema.is(HistoricalTask)(value) && value.id === id) return true;
  return Object.entries(value).some(
    ([key, field]) =>
      ((key === "task_id" || key === "dependent_id" || key === "blocker_id") &&
        field === id) ||
      (key === "path" && Array.isArray(field) && field.includes(id)) ||
      (["task", "before", "after", "next_occurrences"].includes(key) &&
        referencesTask(field, id)) ||
      mentions(field, id),
  );
}

const taskReference = Schema.is(Schema.Struct({ id: TaskId }));

function referencesTask(value: unknown, id: TaskId): boolean {
  return Array.isArray(value)
    ? value.some((entry) => referencesTask(entry, id))
    : taskReference(value) && value.id === id;
}

function maximum<Id extends string>(
  versions: Map<Id, Version>,
  id: Id,
  version: Version,
) {
  if ((versions.get(id) ?? 0) < version) versions.set(id, version);
}

function definitions(
  target: readonly TaskDetails[],
  retained: readonly TaskDetails[],
) {
  const projectsUsed = new Set(retained.map(({ project_id }) => project_id));
  const tagsUsed = new Set(retained.flatMap(({ tags }) => tags));
  const projects = new Set<ProjectId>();
  const tags = new Set<TagId>();
  for (const task of target) {
    if (task.project_id !== null && !projectsUsed.has(task.project_id))
      projects.add(task.project_id);
    for (const id of task.tags) if (!tagsUsed.has(id)) tags.add(id);
  }
  return { projects, tags };
}

export function redactHistory(
  writer: WriteLease,
  id: TaskId,
  queue?: (task: HistoricalTask) => void,
) {
  const entries = allHistory(writer).map((entry) => ({
    entry,
    value: facts(entry),
  }));
  const tasks = entries.flatMap(
    ({ value }) =>
      value?.tasks?.flatMap(({ before, after }) =>
        [before, after].filter((task) => task !== null),
      ) ?? [],
  );
  const series = entries.flatMap(
    ({ value }) =>
      value?.series.flatMap(({ before, after }) =>
        [before, after].filter((definition) => definition !== null),
      ) ?? [],
  );
  const target = tasks.filter((task) => task.id === id);
  const retained = tasks.filter((task) => task.id !== id);
  const seriesIds = new Set<SeriesId>(
    series
      .filter(({ id: seriesId }) => seriesId === `${legacySeriesPrefix}${id}`)
      .map(({ id }) => id),
  );
  for (const task of target) {
    queue?.(task);
    if (task.occurrence) seriesIds.add(task.occurrence.series_id);
  }
  for (const { value } of entries) {
    if (
      !value?.tasks?.some(
        ({ before, after }) => before?.id === id || after?.id === id,
      )
    )
      continue;
    for (const { before, after } of value.series) {
      if (before) seriesIds.add(before.id);
      if (after) seriesIds.add(after.id);
    }
  }
  for (const task of retained) {
    seriesIds.delete(SeriesId.make(`${legacySeriesPrefix}${task.id}`));
    if (task.occurrence) seriesIds.delete(task.occurrence.series_id);
  }
  const erased = definitions(
    [
      ...target,
      ...series.filter(({ id }) => seriesIds.has(id)).map(({ task }) => task),
    ],
    [
      ...retained,
      ...series.filter(({ id }) => !seriesIds.has(id)).map(({ task }) => task),
    ],
  );
  let changed = false;
  for (const { entry, value } of entries) {
    const { event } = entry;
    if (
      event.kind !== "TaskHistoryRedacted" &&
      event.kind !== "TaskAttemptRejected" &&
      event.kind !== "ReminderFired" &&
      !Schema.is(Event)(event)
    )
      continue;
    const taskChanges = value?.tasks ?? [];
    const seriesChanges = value?.series ?? [];
    const edgeChanges = value?.dependencies ?? emptyDependencies;
    const projects = value?.projects ?? [];
    const tags = value?.tags ?? [];
    const taskIds = event.kind === "TaskHistoryRedacted" ? event.task_ids : [];
    const concernsTarget =
      taskIds.includes(id) ||
      taskChanges.some(
        ({ before, after }) => before?.id === id || after?.id === id,
      ) ||
      [...edgeChanges.added, ...edgeChanges.removed].some(
        ({ dependent_id, blocker_id }) =>
          dependent_id === id || blocker_id === id,
      ) ||
      ((event.kind === "TaskAttemptRejected" ||
        event.kind === "ReminderFired") &&
        mentions(event, id));
    const keepSeries = ({ before, after }: (typeof seriesChanges)[number]) => {
      const seriesId = (after ?? before)?.id;
      return seriesId === undefined || !seriesIds.has(seriesId);
    };
    if (
      !concernsTarget &&
      seriesChanges.every(keepSeries) &&
      !projects.some(({ id }) => erased.projects.has(id)) &&
      !tags.some(({ id }) => erased.tags.has(id))
    )
      continue;
    const versions = new Map(
      value?.versions.map(({ id, version }) => [id, version]),
    );
    const seriesVersions = new Map(
      value?.series_versions.map(({ id, version }) => [id, version]),
    );
    for (const { before, after } of taskChanges) {
      for (const task of [before, after])
        if (task?.id === id) maximum(versions, id, task.row_version);
    }
    for (const { before, after } of seriesChanges) {
      for (const series of [before, after])
        if (series && seriesIds.has(series.id))
          maximum(seriesVersions, series.id, series.row_version);
    }
    const replacement: TaskHistoryRedacted = {
      kind: "TaskHistoryRedacted",
      entity_version: 1,
      occurred_at: event.occurred_at,
      original_kind:
        event.kind === "TaskHistoryRedacted" ? event.original_kind : event.kind,
      attempted_kind:
        event.kind === "TaskHistoryRedacted" ||
        event.kind === "TaskAttemptRejected"
          ? event.attempted_kind
          : null,
      task_ids: [...new Set([...taskIds, ...(concernsTarget ? [id] : [])])],
      replay: {
        dependencies: edgeChanges,
        tasks: taskChanges.filter(
          ({ before, after }) => before?.id !== id && after?.id !== id,
        ),
        series: seriesChanges.filter(keepSeries),
        projects: projects.filter(({ id }) => !erased.projects.has(id)),
        tags: tags.filter(({ id }) => !erased.tags.has(id)),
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
  }
  writer.run(
    "DELETE FROM task_dependencies WHERE dependent_id = ? OR blocker_id = ?",
    id,
    id,
  );
  if (writer.run("DELETE FROM tasks WHERE id = ?", id).changes !== 0)
    changed = true;
  for (const id of seriesIds) writer.run("DELETE FROM series WHERE id = ?", id);
  for (const id of erased.projects)
    writer.run("DELETE FROM projects WHERE id = ?", id);
  for (const id of erased.tags) writer.run("DELETE FROM tags WHERE id = ?", id);
  if (changed)
    writer.run(
      "INSERT INTO purged_tasks (id) VALUES (?) ON CONFLICT DO NOTHING",
      id,
    );
  return changed;
}

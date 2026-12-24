import {
  absoluteFilePath,
  type ProfileId,
  Task,
  type TaskId,
  type TaskPriority,
  type TaskStatus,
} from "@todo/domain";
import { Schema } from "effect";
import type { ReadLease, WriteLease } from "../sqlite/transactions.ts";

const taskRow = Schema.decodeUnknownSync(
  Schema.Struct({ payload: Schema.fromJsonString(Task) }),
);

const materializedTaskArrays = new WeakSet<readonly unknown[]>();

const VALID_PRIORITIES = new Set<TaskPriority>(["P1", "P2", "P3", "P4"]);
const VALID_STATUSES = new Set<TaskStatus>([
  "open",
  "done",
  "cancelled",
  "snoozed",
]);
const DATE_PREFIX = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT_PATTERN =
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isInstantString(value: unknown): value is string {
  return typeof value === "string" && INSTANT_PATTERN.test(value);
}

function isValidTaskTimeOrNull(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value !== "object" || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  if (obj.kind === "date") {
    return typeof obj.date === "string" && DATE_PREFIX.test(obj.date);
  }
  if (obj.kind === "instant") {
    return (
      isInstantString(obj.utc) &&
      typeof obj.time_zone === "string" &&
      /^[A-Za-z]/.test(obj.time_zone)
    );
  }
  return false;
}

function isValidOccurrenceOrNull(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value !== "object" || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return (
    isNonEmptyString(obj.id) &&
    isNonEmptyString(obj.series_id) &&
    typeof obj.date === "string" &&
    DATE_PREFIX.test(obj.date) &&
    (obj.time === undefined || isValidTaskTimeOrNull(obj.time))
  );
}

function isValidAttachment(value: unknown): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return false;
  const obj = value as Record<string, unknown>;
  if (!isNonEmptyString(obj.id) || !isInstantString(obj.added_at)) return false;
  if (obj.name !== undefined && !isNonEmptyString(obj.name)) return false;
  if (obj.label !== undefined && !isNonEmptyString(obj.label)) return false;
  if (obj.kind === "file") {
    return typeof obj.path === "string" && absoluteFilePath.test(obj.path);
  }
  if (obj.kind === "image") {
    return (
      typeof obj.path === "string" &&
      absoluteFilePath.test(obj.path) &&
      (obj.byte_size === undefined ||
        (Number.isSafeInteger(obj.byte_size) && (obj.byte_size as number) > 0))
    );
  }
  if (obj.kind === "link") {
    return (
      typeof obj.url === "string" && /^[a-z][a-z\d+.-]*:[^\s]*$/i.test(obj.url)
    );
  }
  return false;
}

function passesTaskShapeGuard(value: unknown): value is Task {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return false;
  const p = value as Record<string, unknown>;
  if (
    !isNonEmptyString(p.id) ||
    !isNonEmptyString(p.profile_id) ||
    !isNonEmptyString(p.title) ||
    !isNonEmptyString(p.source) ||
    !(p.description === null || typeof p.description === "string") ||
    !(p.project_id === null || isNonEmptyString(p.project_id)) ||
    !VALID_PRIORITIES.has(p.priority as TaskPriority) ||
    !VALID_STATUSES.has(p.status as TaskStatus) ||
    !Number.isSafeInteger(p.version) ||
    (p.version as number) < 1 ||
    !(
      p.energy === null ||
      (Number.isSafeInteger(p.energy) &&
        (p.energy as number) >= 1 &&
        (p.energy as number) <= 5)
    ) ||
    !(
      p.estimate_min === null ||
      (Number.isSafeInteger(p.estimate_min) && (p.estimate_min as number) > 0)
    ) ||
    !Array.isArray(p.tags) ||
    !isInstantString(p.created_at) ||
    !isInstantString(p.updated_at) ||
    !(p.completed_at === null || isInstantString(p.completed_at)) ||
    !(p.deleted_at === null || isInstantString(p.deleted_at)) ||
    !isValidTaskTimeOrNull(p.scheduled_at) ||
    !isValidTaskTimeOrNull(p.due_at) ||
    !isValidOccurrenceOrNull(p.occurrence)
  ) {
    return false;
  }
  for (let i = 0; i < p.tags.length; i++) {
    if (!isNonEmptyString(p.tags[i])) return false;
  }
  if (p.attachments !== undefined) {
    if (!Array.isArray(p.attachments)) return false;
    for (let i = 0; i < p.attachments.length; i++) {
      if (!isValidAttachment(p.attachments[i])) return false;
    }
  }
  if (
    p.external_id !== undefined &&
    p.external_id !== null &&
    (typeof p.external_id !== "string" || !/\S/.test(p.external_id))
  ) {
    return false;
  }
  if (
    p.legacy_series_detached !== undefined &&
    p.legacy_series_detached !== true
  ) {
    return false;
  }
  return true;
}

/**
 * Decodes a persisted Task JSON string using a fast checked `JSON.parse` +
 * structural guard, falling back to `Schema.decodeUnknownSync(Task)` on any
 * unexpected or corrupt shape so Schema validation errors remain identical.
 */
export function decodeTrustedTaskPayload(
  payload: string,
  fallbackRow?: unknown,
): Task {
  try {
    const parsed: unknown = JSON.parse(payload);
    if (passesTaskShapeGuard(parsed)) return parsed;
  } catch {
    // Fall through to canonical Schema decoder to preserve error structure.
  }
  return taskRow(fallbackRow ?? { payload }).payload;
}

/**
 * Decodes a persisted Task JSON string for visible-only scans, skipping
 * soft-deleted rows (`deleted_at` present and non-null) before strict Task
 * validation to match `json_extract(payload, '$.deleted_at') IS NULL`.
 */
export function decodeVisibleTaskPayload(
  payload: string,
  fallbackRow?: unknown,
): Task | null {
  try {
    const parsed: unknown = JSON.parse(payload);
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
    ) {
      const deletedAt = (parsed as Record<string, unknown>).deleted_at;
      if (deletedAt !== null && deletedAt !== undefined) {
        return null;
      }
      if (passesTaskShapeGuard(parsed)) return parsed;
    }
  } catch {
    // Fall through to canonical Schema decoder to preserve error structure.
  }
  return taskRow(fallbackRow ?? { payload }).payload;
}

export function decodeTrustedTaskRow(row: unknown): Task {
  if (
    row !== null &&
    typeof row === "object" &&
    "payload" in row &&
    typeof (row as { payload: unknown }).payload === "string"
  ) {
    return decodeTrustedTaskPayload((row as { payload: string }).payload, row);
  }
  return taskRow(row).payload;
}

export function markMaterializedTasks(tasks: readonly Task[]): readonly Task[] {
  const frozen = Object.isFrozen(tasks) ? tasks : Object.freeze(tasks);
  materializedTaskArrays.add(frozen);
  return frozen;
}

export function isMaterializedTasks(
  rows: readonly unknown[],
): rows is readonly Task[] {
  return materializedTaskArrays.has(rows);
}

export function readTask(reader: ReadLease, profile: ProfileId, id: TaskId) {
  const [row] = reader.all(
    "SELECT payload FROM tasks WHERE id = ? AND profile_id = ?",
    id,
    profile,
  );
  return row === undefined ? null : decodeTrustedTaskRow(row);
}

export function readVisibleTask(
  reader: ReadLease,
  profile: ProfileId,
  id: TaskId,
) {
  const task = readTask(reader, profile, id);
  return task?.deleted_at === null ? task : null;
}

export function readTaskByExternalId(
  reader: ReadLease,
  profile: ProfileId,
  externalId: string,
) {
  const [row] = reader.all(
    "SELECT payload FROM tasks WHERE profile_id = ? AND json_extract(payload, '$.external_id') = ?",
    profile,
    externalId,
  );
  return row === undefined ? null : decodeTrustedTaskRow(row);
}

export function readProfileTasks(reader: ReadLease, profile: ProfileId) {
  return materializeTasks(
    reader.all("SELECT payload FROM tasks WHERE profile_id = ?", profile),
  );
}

export type TaskPayloadRow = {
  readonly id: TaskId;
  readonly payload: string;
};

export function readProfileTaskPayloadRows(
  reader: ReadLease,
  profile: ProfileId,
): readonly TaskPayloadRow[] {
  return reader.all(
    `SELECT id, payload FROM tasks
     WHERE profile_id = ?
     ORDER BY id COLLATE BINARY`,
    profile,
  ) as readonly TaskPayloadRow[];
}

export function readVisibleTaskRows(
  reader: ReadLease,
  profile: ProfileId,
): readonly Task[] {
  const rows = readProfileTaskPayloadRows(reader, profile);
  const visible: Task[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    const task = decodeVisibleTaskPayload(row.payload, row);
    if (task !== null) visible.push(task);
  }
  return markMaterializedTasks(visible);
}

export function materializeTasks(rows: readonly unknown[]): readonly Task[] {
  if (materializedTaskArrays.has(rows)) return rows as readonly Task[];
  return rows.map((row) => decodeTrustedTaskRow(row));
}

export function taskIdInUse(reader: ReadLease, id: TaskId) {
  return (
    reader.all(
      "SELECT id FROM tasks WHERE id = ? UNION ALL SELECT id FROM purged_tasks WHERE id = ?",
      id,
      id,
    ).length > 0
  );
}

export function externalIdInUse(reader: ReadLease, task: Task) {
  if (task.external_id == null) return false;
  return (
    reader.all(
      "SELECT id FROM tasks WHERE profile_id = ? AND json_extract(payload, '$.external_id') = ? AND id <> ?",
      task.profile_id,
      task.external_id,
      task.id,
    ).length > 0
  );
}

export function insertTask(writer: WriteLease, task: Task) {
  return (
    writer.run(
      "INSERT INTO tasks(id, profile_id, payload) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING",
      task.id,
      task.profile_id,
      JSON.stringify(task),
    ).changes === 1
  );
}

export function updateTask(writer: WriteLease, before: Task, after: Task) {
  const { changes } = writer.run(
    "UPDATE tasks SET payload = ?, profile_id = ? WHERE id = ? AND profile_id = ? AND version = ?",
    JSON.stringify(after),
    after.profile_id,
    before.id,
    before.profile_id,
    before.version,
  );
  if (changes !== 1) throw new Error("Task projection compare-and-swap failed");
}

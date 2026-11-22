import { type ProfileId, Task, type TaskId } from "@todo/domain";
import { Schema } from "effect";
import type { ReadLease, WriteLease } from "../sqlite/transactions.ts";

const taskRow = Schema.decodeUnknownSync(
  Schema.Struct({ payload: Schema.fromJsonString(Task) }),
);

export function readTask(reader: ReadLease, profile: ProfileId, id: TaskId) {
  const [row] = reader.all(
    "SELECT payload FROM tasks WHERE id = ? AND profile_id = ?",
    id,
    profile,
  );
  return row === undefined ? null : taskRow(row).payload;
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
  return row === undefined ? null : taskRow(row).payload;
}

export function readProfileTasks(reader: ReadLease, profile: ProfileId) {
  return materializeTasks(
    reader.all("SELECT payload FROM tasks WHERE profile_id = ?", profile),
  );
}

export function readVisibleTaskRows(reader: ReadLease, profile: ProfileId) {
  return reader.all(
    `SELECT payload FROM tasks
     WHERE profile_id = ? AND json_extract(payload, '$.deleted_at') IS NULL
     ORDER BY id COLLATE BINARY`,
    profile,
  );
}

export function materializeTasks(rows: readonly unknown[]) {
  return rows.map((row) => taskRow(row).payload);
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

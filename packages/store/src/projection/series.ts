import {
  legacySeriesPrefix,
  type ProfileId,
  Series,
  type SeriesId,
  seriesIdForTask,
  type Task,
  TaskId,
} from "@todo/domain";
import type { SeriesChange } from "@todo/domain/history";
import { Schema } from "effect";
import type { ReadLease, WriteLease } from "../sqlite/transactions.ts";
import { materializeTasks, readVisibleTask } from "./tasks.ts";

const decodeRow = Schema.decodeUnknownSync(
  Schema.Struct({ payload: Schema.fromJsonString(Series) }),
  { onExcessProperty: "error" },
);
const taskId = Schema.decodeUnknownSync(TaskId);

export function seriesForTask(reader: ReadLease, task: Task): Series | null {
  const id = seriesIdForTask(task);
  if (id === null) return null;
  return readSeries(reader, task.profile_id, id);
}

export function readSeries(
  reader: ReadLease,
  profile: ProfileId,
  id: SeriesId,
): Series | null {
  const [row] = reader.all(
    "SELECT payload FROM series WHERE id = ? AND profile_id = ?",
    id,
    profile,
  );
  return row === undefined ? null : decodeRow(row).payload;
}

export const visibleSeriesOccurrences = `
  SELECT payload
  FROM tasks
  WHERE profile_id = ?
    AND json_extract(payload, '$.occurrence.series_id') = ?
    AND json_extract(payload, '$.deleted_at') IS NULL
`;

export function seriesOccurrences(
  reader: ReadLease,
  { id, profile_id }: Series,
) {
  return materializeTasks(reader.all(visibleSeriesOccurrences, profile_id, id));
}

export function legacySeriesOrigin(
  reader: ReadLease,
  { id, profile_id }: Series,
) {
  const legacyId = id.startsWith(legacySeriesPrefix)
    ? id.slice(legacySeriesPrefix.length)
    : "";
  if (legacyId.length === 0) return null;
  const task = readVisibleTask(reader, profile_id, taskId(legacyId));
  return task && task.occurrence === null && !task.legacy_series_detached
    ? task
    : null;
}

export function projectSeries(
  writer: WriteLease,
  profile: ProfileId,
  { before, after }: SeriesChange,
) {
  if (!after || after.profile_id !== profile)
    throw new Error("Invalid Series projection scope");
  const payload = JSON.stringify(after);
  if (before === null) {
    return (
      writer.run(
        "INSERT INTO series(id, profile_id, payload) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING",
        after.id,
        profile,
        payload,
      ).changes === 1
    );
  }
  return (
    writer.run(
      "UPDATE series SET payload = ? WHERE id = ? AND profile_id = ? AND version = ?",
      payload,
      before.id,
      profile,
      before.row_version,
    ).changes === 1
  );
}

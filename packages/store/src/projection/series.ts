import {
  type ProfileId,
  Series,
  SeriesId,
  type Task,
  TaskId,
} from "@todo/domain";
import { Schema } from "effect";
import type { ReadLease, WriteLease } from "../sqlite/transactions.ts";
import type { SeriesChange } from "./series-facts.ts";
import { materializeTasks, readVisibleTask } from "./tasks.ts";

const decodeRow = Schema.decodeUnknownSync(
  Schema.Struct({ payload: Schema.fromJsonString(Series) }),
  { onExcessProperty: "error" },
);
const seriesId = Schema.decodeUnknownSync(SeriesId);
const taskId = Schema.decodeUnknownSync(TaskId);
const legacyPrefix = "legacy-series:";

export function seriesForTask(reader: ReadLease, task: Task): Series | null {
  const id =
    task.occurrence?.series_id ??
    (task.legacy_series_detached ? null : seriesId(legacyPrefix + task.id));
  if (id === null) return null;
  const [row] = reader.all(
    "SELECT payload FROM series WHERE id = ? AND profile_id = ?",
    id,
    task.profile_id,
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
  const legacyId = id.startsWith(legacyPrefix)
    ? id.slice(legacyPrefix.length)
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

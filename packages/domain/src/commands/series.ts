import type { TaskId } from "../entities/ids.ts";
import type {
  CreateSeries,
  EditSeries,
  SetRecurrence,
  SkipOccurrence,
} from "../task-input/series.ts";
import type { TaskAppend } from "./task-append.ts";

export function createSeries<Result>(
  id: TaskId,
  { task, recurrence }: CreateSeries,
  append: TaskAppend<Result>,
) {
  return append({ ...task, id, recurrence, kind: "CreateSeries" });
}

export function editSeries<Result>(
  id: TaskId,
  { from_version, ...input }: EditSeries,
  append: TaskAppend<Result>,
) {
  return append({
    ...input,
    id,
    kind: "EditSeries",
    expectedVersion: from_version,
  });
}

export function skipOccurrence<Result>(
  id: TaskId,
  { from_version }: SkipOccurrence,
  append: TaskAppend<Result>,
) {
  return append({ id, kind: "SkipOccurrence", expectedVersion: from_version });
}

export function setRecurrence<Result>(
  id: TaskId,
  { from_version, ...input }: SetRecurrence,
  append: TaskAppend<Result>,
) {
  return append({
    ...input,
    id,
    kind: "SetRecurrence",
    expectedVersion: from_version,
  });
}

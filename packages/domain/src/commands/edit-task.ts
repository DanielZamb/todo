import type { TaskId } from "../entities/ids.ts";
import type { EditTaskInput, TaskAppend } from "./task-append.ts";

export function editTask<Result>(
  id: TaskId,
  { from_version, ...input }: EditTaskInput,
  append: TaskAppend<Result>,
) {
  return append({
    ...input,
    id,
    kind: "EditTask",
    expectedVersion: from_version,
  });
}

import type { TaskId } from "../entities/ids.ts";
import type { DeleteTaskInput, TaskAppend } from "./task-append.ts";

export function deleteTask<Result>(
  id: TaskId,
  { from_version, ...input }: DeleteTaskInput,
  append: TaskAppend<Result>,
) {
  return append({
    ...input,
    id,
    kind: "DeleteTask",
    expectedVersion: from_version,
  });
}

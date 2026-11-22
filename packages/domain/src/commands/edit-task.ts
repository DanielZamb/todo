import type { TaskId } from "../entities/ids.ts";
import type { EditTaskCommand, EditTaskInput } from "./task-append.ts";

export function editTask<Result>(
  id: TaskId,
  { from_version, ...input }: EditTaskInput,
  append: (command: EditTaskCommand) => Result,
) {
  return append({
    ...input,
    id,
    kind: "EditTask",
    expectedVersion: from_version,
  });
}

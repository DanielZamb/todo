import type { TaskId } from "../entities/ids.ts";
import type { CreateTaskInput, TaskAppend } from "./task-append.ts";

export function createTask<Result>(
  id: TaskId,
  input: CreateTaskInput,
  append: TaskAppend<Result>,
) {
  return append({ ...input, id, kind: "CreateTask" });
}

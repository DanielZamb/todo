import type { TaskId } from "../entities/ids.ts";
import type { CreateTaskInput, TaskAppend } from "./task-append.ts";

export function createTask(
  id: TaskId,
  input: CreateTaskInput,
  append: TaskAppend,
) {
  return append({ ...input, id, kind: "CreateTask" });
}

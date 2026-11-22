import type { TaskId } from "../entities/ids.ts";
import type { CreateTaskCommand, CreateTaskInput } from "./task-append.ts";

export function createTask<Result>(
  id: TaskId,
  input: CreateTaskInput,
  append: (command: CreateTaskCommand) => Result,
) {
  return append({ ...input, id, kind: "CreateTask" });
}

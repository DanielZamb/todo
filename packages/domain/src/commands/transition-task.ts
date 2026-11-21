import type { TaskId } from "../entities/ids.ts";
import type { TaskAppend, TransitionTaskInput } from "./task-append.ts";

export function transitionTask<Result>(
  id: TaskId,
  { from_version, ...input }: TransitionTaskInput,
  append: TaskAppend<Result>,
) {
  return append({
    ...input,
    id,
    kind: "TransitionTask",
    expectedVersion: from_version,
  });
}

import type { TaskId } from "../entities/ids.ts";
import type { TaskAppend, TransitionTaskInput } from "./task-append.ts";

export function transitionTask(
  id: TaskId,
  { from_version, ...input }: TransitionTaskInput,
  append: TaskAppend,
) {
  return append({
    ...input,
    id,
    kind: "TransitionTask",
    expectedVersion: from_version,
  });
}

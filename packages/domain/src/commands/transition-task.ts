import type { TaskId } from "../entities/ids.ts";
import type {
  TransitionTaskCommand,
  TransitionTaskInput,
} from "./task-append.ts";

export function transitionTask<Result>(
  id: TaskId,
  { from_version, ...input }: TransitionTaskInput,
  append: (command: TransitionTaskCommand) => Result,
) {
  return append({
    ...input,
    id,
    kind: "TransitionTask",
    expectedVersion: from_version,
  });
}

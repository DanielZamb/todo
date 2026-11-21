import {
  checkTaskStatusChange,
  type Instant,
  type ProfileId,
  TaskGraph,
  type TaskMutationWitness,
  type TaskStatus,
  type TransitionTaskCommand,
} from "@todo/domain";
import { readTaskNeighborhood } from "../projection/task-neighborhood.ts";
import { readVisibleTask } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { decodeTransition } from "./command.ts";
import {
  missingTaskRefusal,
  taskTransitioned,
  transitionEvents,
} from "./facts.ts";
import type { AppendObservations } from "./observations.ts";
import type { TaskResolution } from "./resolve.ts";
import { advanceTask } from "./task-version.ts";

const statusByAction = {
  complete: "done",
  cancel: "cancelled",
  reopen: "open",
} as const satisfies Record<TransitionTaskCommand["action"], TaskStatus>;

export type TransitionDecision =
  | TaskResolution
  | {
      readonly kind: "refused";
      readonly reason: TaskMutationWitness["code"];
      readonly witness: TaskMutationWitness;
    };

export function resolveTransition(
  reader: ReadLease,
  profile: ProfileId,
  occurredAt: Instant,
  command: TransitionTaskCommand,
  spans: AppendObservations,
): TransitionDecision {
  const parsed = decodeTransition(command);
  if (parsed._tag === "None") return { kind: "refused", reason: "validation" };

  const { id, action, expectedVersion } = parsed.value;
  const before = readVisibleTask(reader, profile, id);
  if (!before)
    return missingTaskRefusal(transitionEvents[action], id, occurredAt);
  if (before.version !== expectedVersion)
    return { kind: "refused", reason: "conflict" };

  if (action === "reopen") {
    if (before.status === "open")
      return { kind: "refused", reason: "validation" };
  } else if (
    (before.status !== "open" && before.status !== "snoozed") ||
    before.occurrence !== null
  ) {
    return { kind: "refused", reason: "validation" };
  }

  const task = {
    ...advanceTask(before, occurredAt),
    status: statusByAction[action],
    completed_at: action === "complete" ? occurredAt : null,
  };

  if (action !== "cancel") {
    const refusal = spans.phase(
      "graph",
      () => {
        const { tasks, edges } = readTaskNeighborhood(reader, before);
        const graph = TaskGraph.from({
          profile_id: profile,
          tasks: [before, ...tasks],
          edges,
        });
        return checkTaskStatusChange(graph, task);
      },
      (refusal) => (refusal ? "refused" : "completed"),
    );
    if (refusal) {
      return {
        kind: "refused",
        reason: refusal.code,
        witness: { ...refusal, generated_at: occurredAt },
      };
    }
  }

  return {
    kind: "accepted",
    before,
    task,
    event: taskTransitioned(transitionEvents[action], before, task),
  };
}

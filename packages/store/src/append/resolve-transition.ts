import {
  checkTaskStatusChange,
  type Instant,
  type ProfileId,
  type SkipOccurrenceCommand,
  TaskGraph,
  type TaskMutationWitness,
  type TaskStatus,
  type TransitionTaskCommand,
} from "@todo/domain";
import { seriesForTask } from "../projection/series.ts";
import { readTaskNeighborhood } from "../projection/task-neighborhood.ts";
import { readTask, readVisibleTask } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { decodeSkipOccurrence, decodeTransition } from "./command.ts";
import {
  missingTaskRefusal,
  type TransitionEvent,
  taskAttempt,
  taskTransitioned,
  transitionEvents,
} from "./facts.ts";
import type { AppendObservations } from "./observations.ts";
import type { TaskResolution } from "./resolve.ts";
import { seriesSuccessor } from "./resolve-series.ts";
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
      readonly received?: TransitionEvent;
    };

export function resolveTransition(
  reader: ReadLease,
  profile: ProfileId,
  occurredAt: Instant,
  command: TransitionTaskCommand | SkipOccurrenceCommand,
  spans: AppendObservations,
): TransitionDecision {
  const skip = command.kind === "SkipOccurrence";
  const parsed = skip
    ? decodeSkipOccurrence(command)
    : decodeTransition(command);
  if (parsed._tag === "None") return { kind: "refused", reason: "validation" };

  const { id, expectedVersion } = parsed.value;
  const action = "action" in parsed.value ? parsed.value.action : "cancel";
  const eventKind = transitionEvents[action];
  const before = (skip ? readTask : readVisibleTask)(reader, profile, id);
  if (!before) return missingTaskRefusal(eventKind, id, occurredAt);
  const attempt = taskAttempt(eventKind, id, occurredAt);
  if (before.version !== expectedVersion)
    return {
      kind: "refused",
      reason: "conflict",
      ...(skip ? { received: attempt } : {}),
    };

  const series = action === "reopen" ? null : seriesForTask(reader, before);
  if (
    skip &&
    (!series || series.deleted_at !== null || before.deleted_at !== null)
  )
    return { kind: "refused", reason: "validation", received: attempt };

  if (action === "reopen") {
    if (before.status === "open")
      return { kind: "refused", reason: "validation" };
  } else if (
    (before.status !== "open" && before.status !== "snoozed") ||
    (before.occurrence !== null && !series)
  ) {
    return { kind: "refused", reason: "validation" };
  }

  const task = {
    ...advanceTask(before, occurredAt),
    status: statusByAction[action],
    completed_at: action === "complete" ? occurredAt : null,
  };

  const successor =
    series?.deleted_at === null
      ? seriesSuccessor(reader, before, series, occurredAt)
      : undefined;
  if (successor?.kind === "refused") return successor;
  const event = taskTransitioned(eventKind, before, task, successor?.tasks);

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
        ...(series ? { received: event } : {}),
      };
    }
  }

  return {
    kind: "accepted",
    before,
    task,
    event,
  };
}

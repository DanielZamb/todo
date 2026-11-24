import {
  decodeConflictBody,
  decodeInvalidTaskMessage,
  decodeRevertDependencyRefusal,
  type IntentOutcome,
  type RevertDependencyRefusal,
} from "@todo/client-core";
import type { OpLogEntry } from "@todo/contract";
import type { Task } from "./commands.ts";
import type { Witness } from "./dependency-presentation.ts";
import { canRevert } from "./history-content.ts";

export type RevertFailureView = {
  readonly kind: "conflict" | "dependency" | "refused" | "message";
  readonly message: string;
  readonly advice?: string;
  readonly witnesses: readonly Witness[];
  readonly loop: boolean;
  readonly latest?: Task | null;
};

const titleWitness = (tasks: readonly Task[], id: Task["id"]): Witness => ({
  id,
  title: tasks.find((task) => task.id === id)?.title ?? id,
});

const capturedWitness = (task: Task): Witness => ({
  id: task.id,
  title: task.title,
  status: task.status,
});

function formatRevertDependencyError(
  error: RevertDependencyRefusal,
  tasks: readonly Task[],
): RevertFailureView {
  switch (error.code) {
    case "dependency_cycle": {
      const itself = error.details.dependent_id === error.details.blocker_id;
      return {
        kind: "dependency",
        message: itself
          ? "Reverting would make a Task depend on itself."
          : "Reverting would create a Dependency loop.",
        witnesses: error.details.path.map((id) => titleWitness(tasks, id)),
        loop: true,
      };
    }
    case "too_many_dependencies":
      return {
        kind: "dependency",
        message:
          "Reverting would exceed the limit of 13 direct Dependencies on a Task.",
        advice: error.message,
        witnesses: [],
        loop: false,
      };
    case "blocked":
      return {
        kind: "dependency",
        message:
          "Cannot revert because a done Task would depend on an unfinished blocker.",
        witnesses: error.details.blockers.map(capturedWitness),
        loop: false,
      };
    case "blocks_done_task":
      return {
        kind: "dependency",
        message:
          "Cannot revert because a done dependent Task requires this Task to remain finished.",
        witnesses: error.details.done_dependents.map(capturedWitness),
        loop: false,
      };
    case "dependency_profile_mismatch":
      return {
        kind: "dependency",
        message:
          "Cannot revert because a Dependency must stay within the same Profile.",
        witnesses: [],
        loop: false,
      };
  }
}

const invalidMessages: ReadonlyMap<string, string> = new Map([
  [
    "task_purged",
    "Cannot revert because this History content was erased by Purge.",
  ],
  ["invalid_revert", "This change can no longer be reverted automatically."],
  [
    "external_id_conflict",
    "Cannot revert move because the destination Profile already has a Task with that External id.",
  ],
  ["validation", "This change cannot be reverted in the Task's current state."],
]);

function revertStatusMessage(status: number, fallback: string): string {
  if (status === 401) return "Sign in again before reverting changes.";
  if (status === 403) return "You do not have permission to revert this Task.";
  if (status === 404) return "That Task or Profile is no longer available.";
  return fallback;
}

export function formatRevertRefusal(
  outcome: Exclude<IntentOutcome, { kind: "settled" | "unchanged" }>,
  tasks: readonly Task[] = [],
): RevertFailureView {
  if (outcome.kind === "refused") {
    const conflict = decodeConflictBody(outcome.refusal.body);
    if (outcome.refusal.status === 409 || conflict) {
      const latest = conflict?.latest ?? outcome.current;
      return {
        kind: "conflict",
        message: latest
          ? `The Task changed to Version ${latest.version}. Reload History before reverting.`
          : "The Task changed on the server. Reload History before reverting.",
        witnesses: [],
        loop: false,
        latest,
      };
    }
    const dependency = decodeRevertDependencyRefusal(outcome.refusal.body);
    if (dependency) {
      return formatRevertDependencyError(dependency, tasks);
    }
    const invalidMsg = decodeInvalidTaskMessage(outcome.refusal.body);
    if (invalidMsg !== undefined) {
      return {
        kind: "refused",
        message: invalidMessages.get(invalidMsg) ?? invalidMsg,
        witnesses: [],
        loop: false,
      };
    }
    return {
      kind: "message",
      message: revertStatusMessage(outcome.refusal.status, outcome.reason),
      witnesses: [],
      loop: false,
    };
  }
  if (outcome.kind === "failed") {
    return {
      kind: "message",
      message: outcome.error.message,
      witnesses: [],
      loop: false,
    };
  }
  if (outcome.kind === "unknown") {
    return {
      kind: "message",
      message: outcome.reason,
      witnesses: [],
      loop: false,
    };
  }
  return {
    kind: "message",
    message:
      "The authorized scope changed. Check History before reverting again.",
    witnesses: [],
    loop: false,
  };
}

export function canSubmitRevert({
  canWrite,
  busy,
  version,
  entry,
  reverted,
}: {
  readonly canWrite: boolean;
  readonly busy: boolean;
  readonly version: Task["version"] | undefined;
  readonly entry: OpLogEntry;
  readonly reverted: ReadonlySet<number>;
}): boolean {
  return (
    canWrite && !busy && version !== undefined && canRevert(entry, reverted)
  );
}

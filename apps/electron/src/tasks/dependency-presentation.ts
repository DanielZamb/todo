import { dependencyRefusal, type IntentOutcome } from "@todo/client-core";
import type { AdditionRefusal } from "@todo/contract";
import type { Task } from "./commands.ts";
import type { DependencyDirection } from "./dependency-choices.ts";

// What the Dependency dialog says when a write settled with a warning, or did not settle: candidate 16's recovery text
// (dependency-presentation.ts `dependencyRecovery`, `dependencyWarning`, `dependencyBatchFailure`), for the two writes the
// dialog makes. Pure: the dialog draws these, and tests read them.
export type DependencyAction = "add" | "remove";
export type Witness = {
  readonly id: Task["id"];
  readonly title: string;
  readonly status?: Task["status"];
};
export type FailureView = {
  // A Conflict has its own button (Reload); the others are dismissed.
  readonly kind: "conflict" | "refused" | "message";
  readonly message: string;
  readonly detail?: string;
  readonly advice?: string;
  readonly witnesses: readonly Witness[];
  // The witnesses are a loop: drawn with arrows, the last one blocking the first.
  readonly loop: boolean;
};
// A Conflict is caution (reload and try again); a refused or failed write is a rejected outcome, so danger. The card and the row it is
// about both take this role, through the app's tokens.
export type FailureRole = "caution" | "danger";
export const failureRole = (kind: FailureView["kind"]): FailureRole =>
  kind === "conflict" ? "caution" : "danger";
type Settled = Extract<IntentOutcome, { kind: "settled" }>;
type Warning = NonNullable<Settled["warnings"]>[number];

export const conflictMessage =
  "This Task changed. Reload its Dependencies before trying again.";
const retryMessage = "Couldn't update Dependencies. Try again.";

const titleOf = (tasks: readonly Task[], id: Task["id"]): Witness => ({
  id,
  title: tasks.find((task) => task.id === id)?.title ?? id,
});
const captured = (task: Task): Witness => ({
  id: task.id,
  title: task.title,
  status: task.status,
});

/** The reason a Dependency was refused, in c16's words, with the Tasks the refusal names. */
export function refusalView(
  error: AdditionRefusal,
  tasks: readonly Task[] = [],
): FailureView {
  const detail = `error ${error.exit_code} - ${error.exit_meaning}`;
  switch (error.code) {
    case "dependency_cycle": {
      const itself = error.details.dependent_id === error.details.blocker_id;
      return {
        kind: "refused",
        message: `${itself ? "A Task can't depend on itself." : "This Dependency would create a loop."} Choose another Task.`,
        detail,
        witnesses: error.details.path.map((id) => titleOf(tasks, id)),
        loop: true,
      };
    }
    case "too_many_dependencies":
      return {
        kind: "refused",
        message:
          "A Task can have at most 13 direct Dependencies. Choose another Task.",
        detail,
        // The server's own sentence: the advice names the count and what to do.
        advice: error.message,
        witnesses: [],
        loop: false,
      };
    case "blocked":
      return {
        kind: "refused",
        message:
          "A done Task can only depend on done or cancelled Tasks. Choose another Task.",
        detail,
        witnesses: error.details.blockers.map(captured),
        loop: false,
      };
    case "dependency_profile_mismatch":
      return {
        kind: "refused",
        message:
          "A Task and its Dependency must be in the same Profile. Choose a Task in this Profile.",
        detail,
        witnesses: [],
        loop: false,
      };
  }
}

/** A warning the server attached to an added edge: the advice, or the path that already implies it. */
export function warningView(warning: Warning, tasks: readonly Task[] = []) {
  return warning.code === "many_dependencies"
    ? { message: warning.message, path: [] as readonly Witness[] }
    : {
        message:
          "This Dependency is already implied by the path below. The Dependency was kept.",
        path: warning.path.map((id) => titleOf(tasks, id)),
      };
}

const statusMessage = (status: number) =>
  status === 401
    ? "Sign in to update Dependencies."
    : status === 403
      ? "Dependencies are read-only with this access."
      : status === 404
        ? "Task not found."
        : status === 400 || status === 422
          ? "Check this Dependency and try again."
          : retryMessage;

/**
 * What a write that did not settle says. A Conflict (409) asks for Reload; a refusal the contract names (the four an add can
 * meet, the profile mismatch a removal can) says why and which Tasks; anything else says what the status means. A refusal that
 * carries no Dependency reason falls to the status, never to a guess.
 */
export function failureView(
  outcome: Exclude<IntentOutcome, { kind: "settled" | "unchanged" }>,
  tasks: readonly Task[] = [],
): FailureView {
  const plain = (message: string): FailureView => ({
    kind: "message",
    message,
    witnesses: [],
    loop: false,
  });
  switch (outcome.kind) {
    case "refused": {
      if (outcome.refusal.status === 409)
        return {
          kind: "conflict",
          message: conflictMessage,
          witnesses: [],
          loop: false,
        };
      // A removal can only meet the profile mismatch, which the add's refusals also name.
      const refusal = dependencyRefusal(outcome.refusal.body);
      return refusal
        ? refusalView(refusal, tasks)
        : plain(statusMessage(outcome.refusal.status));
    }
    case "failed":
      return plain(retryMessage);
    case "unknown":
      return plain(outcome.reason);
    case "stale_scope":
      return plain(
        "The authorized scope changed. Check History before trying again.",
      );
  }
}

/** "Can't add Prepare launch notes." for the row the refusal is about. */
export const attemptedLine = (action: DependencyAction, title: string) =>
  `Can't ${action} ${title}.`;

/** The title of the dialog: "<Task> depends on…" or "<Task> blocks…". */
export const dialogTitle = (title: string, direction: DependencyDirection) =>
  `${title} ${direction === "dependsOn" ? "depends on…" : "blocks…"}`;

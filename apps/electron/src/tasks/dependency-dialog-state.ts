import type { IntentOutcome } from "@todo/client-core";
import type { Task } from "./commands.ts";
import type { DependencyDirection } from "./dependency-choices.ts";
import {
  type DependencyAction,
  type FailureView,
  failureView,
} from "./dependency-presentation.ts";

// The Dependency dialog's state and what each step does to it (candidate 16's dependency-state.ts, without the requests: the
// dialog sends through its own write and tells this what happened). Pure: a step takes the state and returns the next.
type Warning = NonNullable<
  Extract<IntentOutcome, { kind: "settled" }>["warnings"]
>[number];
export type DependencyDialogState = {
  readonly direction: DependencyDirection;
  readonly query: string;
  // The rows with a write in flight, with the state each is being given.
  readonly pending: ReadonlyMap<Task["id"], boolean>;
  // The dependents a Conflict refused: their rows stay off until Reload, because the dialog's Version for them is stale.
  readonly conflicts: ReadonlySet<Task["id"]>;
  readonly failure: FailureView | undefined;
  // The Task a refusal is about, and what was being done to it.
  readonly attempted:
    | { readonly task: Task; readonly action: DependencyAction }
    | undefined;
  readonly warnings: readonly Warning[];
  readonly notice: string;
};

export const openDependencyDialog = (
  direction: DependencyDirection = "dependsOn",
): DependencyDialogState => ({
  direction,
  query: "",
  pending: new Map(),
  conflicts: new Set(),
  failure: undefined,
  attempted: undefined,
  warnings: [],
  notice: "",
});

export const changeDirection = (
  state: DependencyDialogState,
  direction: DependencyDirection,
): DependencyDialogState => ({
  ...state,
  direction,
  failure: undefined,
  attempted: undefined,
  warnings: [],
  notice: "",
});

export const changeQuery = (
  state: DependencyDialogState,
  query: string,
): DependencyDialogState => ({ ...state, query });

/**
 * Whether a row may be pressed. One write at a time for a dependent (each write moves its Version, and the next must be drawn
 * at it): in "dependsOn" the dependent is the root, so every row waits while one write is in flight; in "blocks" each row is
 * its own dependent. A dependent a Conflict refused stays off until Reload.
 */
export function rowDisabled(
  state: DependencyDialogState,
  root: Task["id"],
  candidate: Task["id"],
): boolean {
  const dependent = state.direction === "dependsOn" ? root : candidate;
  return (
    state.conflicts.has(dependent) ||
    (state.direction === "dependsOn"
      ? state.pending.size > 0
      : state.pending.has(candidate))
  );
}

export const startWrite = (
  state: DependencyDialogState,
  candidate: Task["id"],
  checked: boolean,
): DependencyDialogState => ({
  ...state,
  pending: new Map([...state.pending, [candidate, checked]]),
  failure: undefined,
  attempted: undefined,
  warnings: [],
  notice: "",
});

export type Finished = {
  readonly candidate: Task["id"];
  readonly checked: boolean;
  readonly dependent: Task["id"];
  // The Task the row is about, for "Can't add X."
  readonly task: Task;
  readonly outcome: IntentOutcome;
  readonly tasks: readonly Task[];
};

/** A write settled or was refused: the row is free again, and the dialog says what happened. */
export function finishWrite(
  state: DependencyDialogState,
  { candidate, checked, dependent, task, outcome, tasks }: Finished,
): DependencyDialogState {
  const pending = new Map(state.pending);
  pending.delete(candidate);
  const action: DependencyAction = checked ? "add" : "remove";
  if (outcome.kind === "settled")
    return {
      ...state,
      pending,
      warnings: outcome.warnings ?? [],
      notice: checked ? "Dependency added" : "Dependency removed",
    };
  if (outcome.kind === "unchanged")
    return {
      ...state,
      pending,
      warnings: [],
      notice: checked ? "Already linked" : "Already removed",
    };
  const failure = failureView(outcome, tasks);
  return {
    ...state,
    pending,
    failure,
    attempted: { task, action },
    conflicts:
      failure.kind === "conflict"
        ? new Set([...state.conflicts, dependent])
        : state.conflicts,
  };
}

/** Reload: the dialog draws the Tasks as they are now, so a Conflict no longer holds its rows off. */
export const reload = (
  state: DependencyDialogState,
): DependencyDialogState => ({
  ...state,
  conflicts: new Set(),
  failure: undefined,
  attempted: undefined,
});

/** Dismiss a refusal. A Conflict is not dismissed: only Reload answers it. */
export const dismissFailure = (
  state: DependencyDialogState,
): DependencyDialogState =>
  state.failure?.kind === "conflict"
    ? state
    : { ...state, failure: undefined, attempted: undefined };

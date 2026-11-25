import type {
  IntentOutcome,
  ProfileSnapshot,
  TaskQueryRow,
} from "@todo/client-core";
import type { DesktopSession } from "../App.tsx";
import type { Task, TaskCall } from "./commands.ts";

export type SettledPosition = Extract<
  IntentOutcome,
  { kind: "settled" }
>["operation_position"];

import {
  type DependencyDirection,
  type Drawn,
  dependencyWrite,
} from "./dependency-choices.ts";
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

// What the editor tells the dialog about writing. `canWrite`: this Task can be written to from here at all (online, no unsaved change,
// no Conflict, no unknown outcome). `busy`: a write on this Task is in flight, the dialog's own or the editor's.
export type DialogWriting = {
  readonly canWrite: boolean;
  readonly busy: boolean;
};

/** The notice says the Task cannot be written to from here. A write in flight is not that: its rows are held, nothing is read-only. */
export const readOnlyNotice = ({ canWrite }: DialogWriting): boolean =>
  !canWrite;

/** No row takes a press when the Task cannot be written to, or while any write on it is in flight. */
export const writesHeld = ({ canWrite, busy }: DialogWriting): boolean =>
  !canWrite || busy;

/** The row whose write was refused, while its refusal stands. */
export const isAttempted = (
  state: Pick<DependencyDialogState, "failure" | "attempted">,
  id: Task["id"],
): boolean => state.failure !== undefined && state.attempted?.task.id === id;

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

/**
 * What a press on a row does: the write, and the dependent it is about, or nothing. Nothing when the Task cannot be written to,
 * when the row is held (a write in flight, or a Conflict on its dependent), or when the dependent was not drawn: the Version is
 * the one the dialog drew, never one it looks up when the press arrives.
 */
export function pressWrite(
  state: DependencyDialogState,
  {
    canWrite,
    drawn,
    root,
    candidate,
    checked,
  }: {
    readonly canWrite: boolean;
    readonly drawn: Drawn;
    readonly root: Task["id"];
    readonly candidate: Task["id"];
    readonly checked: boolean;
  },
): { readonly call: TaskCall; readonly dependent: Task["id"] } | undefined {
  if (!canWrite || rowDisabled(state, root, candidate)) return undefined;
  const call = dependencyWrite(
    drawn,
    state.direction,
    root,
    candidate,
    checked,
  );
  if (!call) return undefined;
  return {
    call,
    dependent: state.direction === "dependsOn" ? root : candidate,
  };
}

/**
 * Projects live query results back onto the snapshot captured when the dialog opened,
 * keeping highlighted matches while preserving drawn Task Versions and hiding newly
 * arrived external Tasks until an explicit Reload.
 */
export function projectDrawnCandidates(
  rows: readonly TaskQueryRow[],
  drawnSnapshot: Pick<ProfileSnapshot, "tasks">,
): {
  readonly tasks: readonly Task[];
  readonly matches: ReadonlyMap<Task["id"], TaskQueryRow["search_matches"]>;
} {
  const tasks: Task[] = [];
  const matches = new Map<Task["id"], TaskQueryRow["search_matches"]>();
  for (const row of rows) {
    const drawnTask = drawnSnapshot.tasks.get(row.id);
    if (!drawnTask) continue;
    tasks.push(drawnTask);
    const filtered = row.search_matches?.filter((range) =>
      range.field === "title"
        ? row.title === drawnTask.title
        : range.field === "description"
          ? row.description === drawnTask.description
          : true,
    );
    if (filtered && filtered.length > 0) matches.set(row.id, filtered);
  }
  return { tasks, matches };
}

/** Whether `through` has incorporated `position` on the same snapshot generation. */
export function coversOperationPosition(
  through: ProfileSnapshot["through"] | undefined,
  position: SettledPosition,
): boolean {
  if (through === undefined) return true;
  return (
    through.generation === position.generation && through.seq >= position.seq
  );
}

/** Whether a live snapshot update should advance the frozen dialog snapshot after a committed write. */
export function shouldRefreshDrawnSnapshot(
  liveSnapshot: Pick<ProfileSnapshot, "through">,
  awaitingPosition: SettledPosition | null,
): boolean {
  return (
    awaitingPosition !== null &&
    coversOperationPosition(liveSnapshot.through, awaitingPosition)
  );
}

export type DrawnCandidateSearch =
  | {
      readonly kind: "list";
      readonly tasks: readonly Task[];
      readonly matches: ReadonlyMap<Task["id"], TaskQueryRow["search_matches"]>;
    }
  | { readonly kind: "error"; readonly message: string };

/**
 * Queries live `snapshot` (required by session-bridges), then projects returned rows onto
 * `drawnSnapshot` so candidates keep the Version the dialog opened on.
 */
export async function searchDrawnCandidates(
  session: Pick<DesktopSession, "queryTasks">,
  liveSnapshot: ProfileSnapshot,
  drawnSnapshot: Pick<ProfileSnapshot, "tasks">,
  query: string,
): Promise<DrawnCandidateSearch | undefined> {
  const answer = await session.queryTasks(
    liveSnapshot,
    {
      view: { kind: "list" },
      ...(query ? { input: { kind: "text", text: query } } : {}),
    },
    { lane: "dependency-search" },
  );
  if (!answer) return undefined;
  if (answer.kind === "list") {
    return {
      kind: "list",
      ...projectDrawnCandidates(answer.tasks, drawnSnapshot),
    };
  }
  return {
    kind: "error",
    message:
      answer.kind === "too_broad"
        ? answer.error.message
        : "Couldn't search Tasks. Try again.",
  };
}

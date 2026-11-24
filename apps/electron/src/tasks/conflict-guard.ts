import {
  editTask,
  setRecurrence,
  type Task,
  type TaskCall,
  type Transition,
  transitionTask,
} from "./commands.ts";
import type { MergeValues } from "./conflict-merge.ts";
import type { WriteState } from "./task-write.ts";

// A refusal that names the latest accepted Task means a draft was made against a Version that is
// no longer the latest. Resending it at the latest Version would overwrite the other change
// unseen, so nothing sends it on its own: the draft is kept, and Save (or Review conflict) opens
// the Conflict resolution view, where a choice for every overlap decides what the next save
// carries, at the latest Version (conflict-view.tsx, P1 6886134b).
export const conflictNotice = (latest: { readonly version: number }) =>
  `Version ${latest.version} was accepted since you opened this Task. Your changes are kept and not sent. Review the conflict to choose what to keep.`;

export type SavePlan = "none" | "edit" | "transition" | "review" | "series";

// What Save does. While a conflict stands nothing is sent: Save opens the view, for a draft and
// for a transition that was refused alike. A draft that is only a parked Series rule (`ruleOnly`) has no field to send:
// Save opens the Series dialog on it, where Save Series sends it at its base Version.
export function savePlan({
  canWrite,
  busy,
  unknown,
  dirty,
  conflict,
  attemptedTransition,
  ruleOnly = false,
}: {
  canWrite: boolean;
  busy: boolean;
  unknown: boolean;
  dirty: boolean;
  conflict: boolean;
  attemptedTransition: boolean;
  ruleOnly?: boolean;
}): SavePlan {
  if (!canWrite || busy || unknown) return "none";
  if (conflict) return dirty || attemptedTransition ? "review" : "none";
  if (!dirty) return "none";
  return ruleOnly ? "series" : "edit";
}

// Whether Save has anything to do.
export const saveGate = (input: Parameters<typeof savePlan>[0]) => ({
  canSave: savePlan(input) !== "none",
});

// What Save resolution (or Retry action) sends: always against the latest accepted Version, never the
// Version the draft started from. A refused transition carries no draft and is sent again; a draft is
// sent as the merged values, of which `editTask` keeps only what differs from the latest.
export function resolutionCall(
  latest: Task,
  merged: MergeValues,
  transition?: Transition,
  detach = false,
): TaskCall {
  if (transition) return transitionTask(latest, transition);
  if (detach) return setRecurrence(latest, merged, latest.version, null);
  return editTask(
    latest,
    {
      title: merged.title,
      description: merged.description,
      priority: merged.priority,
      energy: merged.energy,
      project_id: merged.project_id,
      tags: merged.tags,
      due_at: merged.due_at,
      scheduled_at: merged.scheduled_at,
      estimate_min: merged.estimate_min,
    },
    latest.version,
  );
}

// Escape goes Back from the view when it is open and focus is inside it (the view is a region of the
// window, so Escape elsewhere is not its to take); Back keeps the draft and sends nothing.
export const escapeIsBack = (viewOpen: boolean, focusInside: boolean) =>
  viewOpen && focusInside;

// Where focus goes when the view closes: back to the control that opened it, or, when that control is gone
// (the resolution settled and the note went with it), to the editor.
export const focusTarget = <Target extends { readonly isConnected: boolean }>(
  opener: Target | null,
  fallback: Target | null,
) => (opener?.isConnected ? opener : fallback);

// The latest accepted Task the view shows is the one a refusal named, frozen there (candidates 15 and 16 refresh it only
// on a refused save). A newer Version that reaches the snapshot while the view is open changes nothing the person is
// choosing between: `newer` only lets the view say so, and the next refused Save resolution names it and starts over.
export function conflictLatest(
  refused: Task | undefined,
  task: Pick<Task, "version">,
): { latest: Task | undefined; newer: boolean } {
  return {
    latest: refused,
    newer: refused !== undefined && task.version > refused.version,
  };
}

// The editor's own conflict note is said once. While the Series dialog is open it is the dialog that owns the refusal
// (it shows the note and its Review conflict), and the editor behind the modal would offer a second, identical action for
// the same conflict. The note returns when the dialog closes.
export const conflictPanelShown = (
  conflict: Task | undefined,
  seriesOpen: boolean,
): boolean => conflict !== undefined && !seriesOpen;

export const newerNotice = "A newer Version arrived; saving will show it.";

// The conflict the view and the Series dialog show. A refusal names it; while the write that answers it is in flight, or
// did not settle (failed, unknown outcome, stale scope), the last one stands: the person is still choosing, and the view
// must stay to take the next refusal (which refreshes it) or to say what went wrong. It ends when a write settled.
export function standingConflict(
  conflict: Task | undefined,
  kept: Task | undefined,
  state: WriteState["kind"],
): Task | undefined {
  if (conflict) return conflict;
  return state === "pending" ||
    state === "failed" ||
    state === "unknown" ||
    state === "stale_scope"
    ? kept
    : undefined;
}

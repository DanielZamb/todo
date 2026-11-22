// A refusal that names the latest accepted Task means a draft was made against a
// Version that is no longer the latest. Resending it at the latest Version would
// overwrite the other change unseen, so nothing sends it: the draft is kept, Save
// and Skip are unavailable with the reason, and Review conflict shows the latest
// accepted values. Resolving the overlap (Your change against Latest accepted, a
// choice for every overlap, STATES.md "Conflict resolution") is the Conflict
// resolution view's job (P1 6886134b); until it exists no path resends a draft.
export const conflictNotice = (latest: { readonly version: number }) =>
  `Version ${latest.version} was accepted since you opened this Task. Your changes are kept and not sent. Review the conflict first.`;

export type SavePlan = "none" | "edit" | "transition";

// What Save does. A transition retried after a conflict carries no draft and is
// unchanged; a draft is written only against the Version it was made on.
export function savePlan({
  canWrite,
  busy,
  unknown,
  dirty,
  conflict,
  attemptedTransition,
}: {
  canWrite: boolean;
  busy: boolean;
  unknown: boolean;
  dirty: boolean;
  conflict: boolean;
  attemptedTransition: boolean;
}): SavePlan {
  if (!canWrite || busy || unknown) return "none";
  if (conflict) return attemptedTransition ? "transition" : "none";
  return dirty ? "edit" : "none";
}

// Whether Save has anything to send, and why not when a conflict is the reason.
export function saveGate(input: Parameters<typeof savePlan>[0]) {
  return {
    canSave: savePlan(input) !== "none",
    blockedByConflict:
      input.conflict && !input.attemptedTransition && input.dirty,
  };
}

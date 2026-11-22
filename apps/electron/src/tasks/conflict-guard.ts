import type { TaskDraft } from "./commands.ts";

// A refusal that names the latest accepted Task means a draft was made against a
// Version that is no longer the latest. Resending it at the latest Version would
// overwrite the other change unseen, so nothing sends it: the draft is kept, Save
// and Skip are unavailable with the reason, and Review conflict shows the latest
// accepted values beside the draft.
//
// The way on is an explicit "Start from Version N" (startFrom below): it loads the latest
// accepted rule and fields into the form as the new base, keeps the earlier draft on screen
// as a read-only reference, and sends nothing itself. Save is then an ordinary Save against
// Version N, so a second conflict repeats the whole flow. No value of the stale draft is
// carried into the form: resolving an overlap field by field (Your change against Latest
// accepted) is the Conflict resolution view's job (P1 6886134b).
export const conflictNotice = (
  latest: { readonly version: number },
  reviewed = false,
) =>
  `Version ${latest.version} was accepted since you opened this Task. Your changes are kept and not sent. ${
    reviewed
      ? `Start from Version ${latest.version} to apply your changes again.`
      : "Review the conflict first."
  }`;

export const startLabel = (latest: { readonly version: number }) =>
  `Start from Version ${latest.version}`;

// A field the draft would write that the latest accepted Task holds differently.
export type ConflictField = {
  key: keyof TaskDraft;
  label: string;
  yours: string;
  latest: string;
  // The description is a hidden value: it stays behind its reveal switch.
  hidden: boolean;
};

// The rule side of a Series review: the draft's rule against the latest accepted one.
export type ConflictRule = {
  yours: { name: string; rrule: string };
  latest: { name: string; rrule: string };
};

// What "Start from Version N" keeps on screen, read only, for the person to re-apply by hand.
export type ConflictReference = {
  version: number;
  fields: readonly ConflictField[];
  rule?: ConflictRule | undefined;
};

const draftKeys = ["title", "description", "priority", "energy"] as const;
const labels: Readonly<Record<keyof TaskDraft, string>> = {
  title: "Title",
  description: "Description",
  priority: "Priority",
  energy: "Energy",
};

const shown = (key: keyof TaskDraft, value: TaskDraft[keyof TaskDraft]) => {
  if (key === "energy") return value === null ? "None" : String(value);
  return value === "" || value === null ? "Empty" : String(value);
};

// One row for each field Save would carry (the draft against its base) that the latest
// accepted Task holds differently. A field only the other writer changed is not the
// draft's, and a field both sides changed to the same value has nothing to review.
export function conflictFields(
  base: TaskDraft,
  values: TaskDraft,
  latest: TaskDraft,
): ConflictField[] {
  return draftKeys.flatMap((key) =>
    values[key] === base[key] || values[key] === latest[key]
      ? []
      : [
          {
            key,
            label: labels[key],
            yours: shown(key, values[key]),
            latest: shown(key, latest[key]),
            hidden: key === "description",
          },
        ],
  );
}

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

/** Why a Profile cannot be deleted, in the order the rules are checked. */
export type ProfileDeletionRefusalCode =
  | "not_found"
  | "last_profile"
  | "profile_not_empty";

export interface ProfileDeletionFacts {
  /** The Profile exists and no committed ProfileDeleted covers it. */
  readonly live: boolean;
  /** Every live Profile, the target included. */
  readonly liveProfiles: number;
  /** Tasks of the target that are not deleted. */
  readonly visibleTasks: number;
  /** "Delete Tasks too" was explicitly selected. */
  readonly withTasks: boolean;
}

export type ProfileDeletionDecision =
  | { readonly kind: "delete" }
  | {
      readonly kind: "refused";
      readonly code: ProfileDeletionRefusalCode;
      readonly message: string;
      readonly visible_task_count: number;
    };

const notFound = "Profile not found; run todo profile list";
const lastProfile =
  "The last remaining Profile cannot be deleted; create another Profile first";
const notEmpty = (count: number) =>
  `Profile has ${count} visible ${count === 1 ? "Task" : "Tasks"}; use --with-tasks to delete ${count === 1 ? "it" : "them"} recoverably first`;

/**
 * Delete a Profile. A Profile that is absent or already deleted is not found,
 * the last live Profile stays, and visible Tasks need "Delete Tasks too".
 * Deleted Tasks do not count. The checks run in that order, for a dry run and
 * for the deletion alike.
 */
export function decideProfileDeletion({
  live,
  liveProfiles,
  visibleTasks,
  withTasks,
}: ProfileDeletionFacts): ProfileDeletionDecision {
  const refused = (code: ProfileDeletionRefusalCode, message: string) =>
    ({
      kind: "refused",
      code,
      message,
      visible_task_count: live ? visibleTasks : 0,
    }) as const;
  if (!live) return refused("not_found", notFound);
  if (liveProfiles === 1) return refused("last_profile", lastProfile);
  if (visibleTasks > 0 && !withTasks)
    return refused("profile_not_empty", notEmpty(visibleTasks));
  return { kind: "delete" };
}

/** The Owner's Snapshot taken right before a deletion. Prune keeps it for pre_change_days. */
export const profileDeletionSnapshotReason = (name: string) =>
  `before Profile delete ${name}`;

import type { Profile, ProfileDeletionFacts, ProfileId } from "@todo/domain";
import { classifyProfile, liveProfiles } from "../authority/profiles.ts";
import { materializeTasks, readVisibleTaskRows } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

/**
 * What the deletion rules need, read in the lease that decides: the target's
 * liveness, how many Profiles are live, its visible Task ids in id order and
 * the unrevoked Tokens scoped to it.
 */
export function readProfileDeletionFacts(
  reader: ReadLease,
  profile: ProfileId,
  withTasks: boolean,
) {
  const target = classifyProfile(reader, profile);
  const live = target.kind === "present";
  const visibleTasks = live
    ? materializeTasks(readVisibleTaskRows(reader, profile))
    : [];
  const taskIds = visibleTasks.map(({ id }) => id);
  const tokenIds = live
    ? reader
        .all(
          "SELECT id FROM credentials WHERE profile = ? AND revoked_at IS NULL ORDER BY id",
          profile,
        )
        .map((row) => (row as { readonly id: string }).id)
    : [];
  const facts: ProfileDeletionFacts = {
    live,
    liveProfiles: liveProfiles(reader, null).length,
    visibleTasks: taskIds.length,
    withTasks,
  };
  return {
    facts,
    target:
      target.kind === "present" ? (target.profile satisfies Profile) : null,
    visibleTasks,
    taskIds,
    tokenIds,
  };
}

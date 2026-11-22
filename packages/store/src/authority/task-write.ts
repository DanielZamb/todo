import type { ProfileId } from "@todo/domain";
import type { ReadLease, WriteLease } from "../sqlite/transactions.ts";
import { credentialActor } from "./actor.ts";
import { authRejected } from "./audit.ts";
import type { AuthObservation } from "./model.ts";
import { hasProfileId } from "./profiles.ts";
import { resolveAuthority } from "./resolve.ts";

export function taskWriteAuthority(
  lease: ReadLease,
  credential: string,
  profile: ProfileId,
  time: number,
  observe: ((sample: AuthObservation) => void) | undefined,
) {
  const resolved = resolveAuthority(
    lease,
    { kind: "secret", secret: credential },
    { kind: "write", profile },
    time,
    observe,
  );
  if (resolved.kind === "denied") return resolved;
  const actor = credentialActor(resolved.credential);
  if (resolved.profile?.kind === "deleted")
    return { kind: "profile_deleted", actor } as const;
  if (resolved.profile?.kind !== "present")
    return { kind: "profile_absent" } as const;
  return {
    kind: "allowed",
    actor,
    profile: resolved.profile.profile.id,
  } as const;
}

/**
 * The read check a Revert passes before any write check, as candidate 15's
 * `readState` does (auth.ts:1426-1442, commands.ts:1927): a credential that
 * cannot read the Profile is refused here and audited as `read`. A Profile that
 * is deleted or absent is left to the write check that follows.
 */
export function authorizeTaskReader(
  writer: WriteLease,
  credential: string,
  profile: ProfileId,
  time: number,
  observe: ((sample: AuthObservation) => void) | undefined,
) {
  const resolved = resolveAuthority(
    writer,
    { kind: "secret", secret: credential },
    { kind: "read", profile },
    time,
    observe,
  );
  if (resolved.kind !== "denied") return { kind: "allowed" } as const;
  authRejected(
    writer,
    {
      action: "read",
      actor: resolved.actor,
      profile: hasProfileId(writer, profile) ? profile : null,
      time,
    },
    resolved.refusal.detail,
  );
  return resolved.refusal;
}

export function authorizeTaskWriter(
  writer: WriteLease,
  credential: string,
  profile: ProfileId,
  time: number,
  observe: ((sample: AuthObservation) => void) | undefined,
  // Candidate 15 records a Task write refused at the door as `mutate`, and a
  // move or copy, which authenticates its source and destination, as `authenticate`.
  action: "mutate" | "authenticate" = "mutate",
) {
  const authority = taskWriteAuthority(
    writer,
    credential,
    profile,
    time,
    observe,
  );
  if (authority.kind !== "denied") return authority;
  authRejected(
    writer,
    {
      action,
      actor: authority.actor,
      profile: hasProfileId(writer, profile) ? profile : null,
      time,
    },
    authority.refusal.detail,
  );
  return authority.refusal;
}

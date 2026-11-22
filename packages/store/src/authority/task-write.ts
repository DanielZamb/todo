import type { ProfileId } from "@todo/domain";
import type { ReadLease, WriteLease } from "../sqlite/transactions.ts";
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
  if (resolved.profile?.kind === "deleted")
    return { kind: "profile_deleted", actor: resolved.credential.id } as const;
  if (resolved.profile?.kind !== "present")
    return { kind: "profile_absent" } as const;
  return {
    kind: "allowed",
    actor: resolved.credential.id,
    profile: resolved.profile.profile.id,
  } as const;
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

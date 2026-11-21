import type { ProfileId } from "@todo/domain";
import type { ReadLease, WriteLease } from "../sqlite/transactions.ts";
import { authRejected } from "./audit.ts";
import type { AuthObservation } from "./model.ts";
import { profileById, resolveAuthority } from "./resolve.ts";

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
  return resolved.profile === null
    ? ({ kind: "profile_absent" } as const)
    : ({ kind: "allowed", actor: resolved.credential.id } as const);
}

export function authorizeTaskWriter(
  writer: WriteLease,
  credential: string,
  profile: ProfileId,
  time: number,
  observe: ((sample: AuthObservation) => void) | undefined,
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
      action: "mutate",
      actor: authority.actor,
      profile: profileById(writer, profile) === null ? null : profile,
      time,
    },
    authority.refusal.detail,
  );
  return authority.refusal;
}

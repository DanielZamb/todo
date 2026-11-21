import type { ProfileId } from "@todo/domain";
import type { ReadLease } from "../sqlite/transactions.ts";
import type { AuthObservation } from "./model.ts";
import { resolveAuthority } from "./resolve.ts";

const credentialGrant = Symbol("verified credential grant");
export type ProfileGrant = { readonly [credentialGrant]: true };

export function profileGrants() {
  const grants = new WeakMap<
    ProfileGrant,
    { readonly id: string; readonly profile: ProfileId }
  >();
  return {
    close(grant: ProfileGrant) {
      grants.delete(grant);
    },
    issue(profile: ProfileId, id: string) {
      const grant: ProfileGrant = Object.freeze({ [credentialGrant]: true });
      grants.set(grant, { id, profile });
      return grant;
    },
    resolve(
      reader: ReadLease,
      grant: ProfileGrant,
      now: number,
      observe?: (sample: AuthObservation) => void,
    ) {
      const access = grants.get(grant);
      if (!access) return null;
      return {
        profile: access.profile,
        authority: resolveAuthority(
          reader,
          { kind: "verified_id", id: access.id },
          { kind: "read", profile: access.profile },
          now,
          observe,
        ),
      };
    },
  };
}

export type ProfileGrants = ReturnType<typeof profileGrants>;

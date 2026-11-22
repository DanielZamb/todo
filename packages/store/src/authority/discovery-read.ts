import type { ProfileId } from "@todo/domain";
import type { Store } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import type { AuthObservation } from "./model.ts";
import {
  auditReadRefusal,
  authorizationSpans,
  resolveAuthority,
} from "./resolve.ts";

/**
 * A read across the Profiles one credential may see, with no Profile named.
 * It resolves the credential in the Read cut, hands the caller the Profile the
 * credential is scoped to (null for the Owner and unscoped Tokens) and audits a
 * refusal once per actor and reason per minute.
 */
export function discoveryRead<A>(
  store: Store,
  now: () => number,
  observe: ((sample: AuthObservation) => void) | undefined,
  secret: string,
  read: (reader: ReadLease, scope: ProfileId | null) => A,
) {
  const time = now();
  const spans = authorizationSpans(observe);
  try {
    const { value } = store.readCut((reader) => {
      const authority = resolveAuthority(
        reader,
        { kind: "secret", secret },
        { kind: "discovery" },
        time,
        spans.collect,
      );
      if (authority.kind === "denied") return authority;
      return {
        kind: "read",
        value: read(reader, authority.credential.profile),
      } as const;
    });
    if (value.kind === "read") return value;
    const { actor, refusal } = value;
    auditReadRefusal(
      store,
      { action: "read", actor, profile: null, time },
      refusal,
    );
    return refusal;
  } finally {
    spans.deliver();
  }
}

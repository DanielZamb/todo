import type {
  AuthRejectionPage,
  AuthRejectionQuery,
} from "@todo/domain/history";
import { authRejectionPage } from "../queries/auth-rejections.ts";
import type { Store } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import type { AuthObservation, AuthRefusal } from "./model.ts";
import {
  auditReadRefusal,
  authorizationSpans,
  resolveAuthority,
} from "./resolve.ts";

const access = { kind: "owner" } as const;
// A poll once a second is not an observation of the store.
const quiet = () => undefined;

/**
 * What only the Owner's Session may read: the Diagnostics snapshot, and the
 * question whether a credential is still that Session.
 */
export function diagnosticsOperations(
  store: Store,
  now: () => number,
  observe?: (sample: AuthObservation) => void,
) {
  /**
   * Runs `read` over one read lease for the Owner's Session, and gives what
   * it returned with the time of the request. Any other credential, or none,
   * is refused, `read` is never run, and the refusal is recorded as an
   * `AuthAttemptRejected` row (a repeat within the minute is merged). The
   * cut is quiet.
   */
  function diagnosticsRead<A>(
    secret: string,
    read: (reader: ReadLease, time: number) => A,
  ) {
    const time = now();
    const spans = authorizationSpans(observe);
    try {
      const { value } = store.readCut((reader) => {
        const result = resolveAuthority(
          reader,
          { kind: "secret", secret },
          access,
          time,
          spans.collect,
        );
        return result.kind === "denied"
          ? result
          : ({ kind: "read", value: read(reader, time), time } as const);
      }, quiet);
      if (value.kind !== "denied") return value;
      auditReadRefusal(
        store,
        { action: "read", actor: value.actor, profile: null, time },
        value.refusal,
      );
      return value.refusal satisfies AuthRefusal;
    } finally {
      spans.deliver();
    }
  }
  return {
    diagnosticsRead,
    /** A page of refused sign-ins and access attempts for the Owner's Session, refused and recorded as `diagnosticsRead` is. */
    authRejections(
      secret: string,
      query: AuthRejectionQuery,
    ):
      | { readonly kind: "read"; readonly value: AuthRejectionPage }
      | AuthRefusal {
      return diagnosticsRead(secret, (reader) =>
        authRejectionPage(reader, query),
      );
    },
    /**
     * Whether `secret` is the Owner's Session now. Quiet: no row, no Span, and
     * no storage observation, since it is asked more than once per request.
     */
    ownerPermit(secret: string): "current-owner-session" | "denied" {
      const { value } = store.readCut(
        (reader) =>
          resolveAuthority(reader, { kind: "secret", secret }, access, now()),
        quiet,
      );
      return value.kind === "denied" ? "denied" : "current-owner-session";
    },
  };
}

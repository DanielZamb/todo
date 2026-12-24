import type { ProfileId } from "@todo/domain";
import { type Actor, credentialActor } from "../authority/actor.ts";
import {
  type AuthorityOptions,
  type AuthRefusal,
  type ProfileAccess,
  refused,
} from "../authority/model.ts";
import type {
  ProfileGrant,
  ProfileGrants,
} from "../authority/profile-grants.ts";
import type { classifyProfile } from "../authority/profiles.ts";
import {
  auditReadRefusal,
  authorizationSpans,
  resolveAuthority,
} from "../authority/resolve.ts";
import { readPublicPosition } from "../sqlite/generation.ts";
import type { Store } from "../sqlite/store.ts";
import {
  type ReadLease,
  requireSynchronous,
  type SyncBody,
} from "../sqlite/transactions.ts";
import { type FeedBatch, type FeedRange, readFeedBatch } from "./batch.ts";
import { type FeedCut, readProfileFacts } from "./cut.ts";
import { readFeedPosition } from "./position.ts";

type Scope = ReturnType<typeof classifyProfile>;
type ValidGrant = {
  readonly profile: ProfileId;
  readonly scope: Scope;
};

export type FeedDelivery<A> = {
  readonly kind: "prepared";
  readonly deliver: <B>(
    consume: SyncBody<A, B>,
  ) =>
    | { readonly kind: "delivered"; readonly value: B }
    | { readonly kind: "stale" }
    | AuthRefusal;
};

function freezeFacts<A>(value: A): A {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeFacts(child);
    Object.freeze(value);
  }
  return value;
}

function sameScope(before: Scope, current: Scope) {
  return before.kind === "deleted"
    ? current.kind === "deleted" && before.seq === current.seq
    : before.kind === current.kind;
}

const quiet = () => undefined;

export function feedReads(
  store: Store,
  grants: ProfileGrants,
  now: () => number,
  observe: AuthorityOptions["observe"],
) {
  function inspect<A>(
    grant: ProfileGrant,
    select: (lease: ReadLease, access: ValidGrant) => A,
    measured: boolean,
  ) {
    const spans = authorizationSpans(measured ? observe : undefined);
    const denial: { actor: Actor; profile: ProfileId }[] = [];
    try {
      const time = now();
      const cut = store.readCut(
        (lease) => {
          const resolved = grants.resolve(lease, grant, time, spans.collect);
          if (resolved === null) return refused("invalid_credential");
          const { authority, profile } = resolved;
          if (authority.kind === "denied") {
            denial.push({ actor: authority.actor, profile });
            return authority.refusal;
          }
          const scope = authority.profile;
          if (scope === null) throw new Error("Expected a Profile feed grant");
          if (scope.kind === "deleted" && authority.credential.profile !== null)
            return refused("profile_deleted");
          return {
            kind: "selected",
            scope,
            data: select(lease, { profile, scope }),
          } as const;
        },
        measured ? undefined : quiet,
      );
      // A credential refused while its stream is open is audited like one
      // refused at the door (candidate 15: action authenticate, once a minute).
      const [refusedAt] = denial;
      if (cut.value.kind === "auth_refused" && refusedAt)
        auditReadRefusal(
          store,
          { action: "authenticate", ...refusedAt, time },
          cut.value,
        );
      return cut;
    } finally {
      spans.deliver();
    }
  }

  function prepare<A>(
    grant: ProfileGrant,
    select: (lease: ReadLease, access: ValidGrant) => A,
  ): FeedDelivery<A> | AuthRefusal {
    const { value, marker } = inspect(grant, select, true);
    if (value.kind === "auth_refused") return value;
    const data = freezeFacts(value.data);
    const delivery: FeedDelivery<A> = {
      kind: "prepared",
      deliver(consume) {
        const current = inspect(grant, quiet, false);
        if (current.value.kind === "auth_refused") return current.value;
        if (
          current.marker.generation !== marker.generation ||
          !sameScope(value.scope, current.value.scope)
        )
          return { kind: "stale" };
        return {
          kind: "delivered",
          value: requireSynchronous(consume(data)),
        };
      },
    };
    return Object.freeze(delivery);
  }

  return {
    open(access: ProfileAccess, signal?: AbortSignal) {
      if (signal?.aborted) return { kind: "closed" } as const;
      const time = now();
      const spans = authorizationSpans(observe);
      try {
        const { value } = store.readCut((lease) =>
          resolveAuthority(
            lease,
            { kind: "secret", secret: access.credential },
            { kind: "read", profile: access.profile },
            time,
            spans.collect,
          ),
        );
        if (value.kind === "denied") {
          auditReadRefusal(
            store,
            {
              action: "authenticate",
              actor: value.actor,
              profile: access.profile,
              time,
            },
            value.refusal,
          );
          return value.refusal;
        }
        if (value.profile?.kind === "deleted") {
          // Candidate 15's stream open is perform("authenticate") around
          // credentialCheck, which throws profile_deleted for any credential.
          auditReadRefusal(
            store,
            {
              action: "authenticate",
              actor: credentialActor(value.credential),
              profile: access.profile,
              time,
            },
            refused("profile_deleted"),
          );
          return { kind: "profile_deleted" } as const;
        }
        if (signal?.aborted) return { kind: "closed" } as const;
        const grant = grants.issue(access.profile, value.credential.id);
        const close = () => {
          signal?.removeEventListener("abort", close);
          grants.close(grant);
        };
        signal?.addEventListener("abort", close, { once: true });
        return { kind: "opened", grant, close } as const;
      } finally {
        spans.deliver();
      }
    },
    position(grant: ProfileGrant) {
      return prepare(grant, (lease, { scope }) => ({
        scope: scope.kind,
        position: readFeedPosition(lease),
      }));
    },
    cut(grant: ProfileGrant) {
      return prepare<FeedCut>(grant, (lease, { scope }) => {
        if (scope.kind === "deleted") return { kind: "scope_gone" };
        if (scope.kind === "absent") return { kind: "profile_absent" };
        return {
          kind: "cut",
          position: readFeedPosition(lease),
          facts: readProfileFacts(lease, scope.profile),
        };
      });
    },
    /**
     * Whether a `batch` of this range would find nothing: the credential still
     * holds, the Profile is not deleted, the database was not restored and the
     * Operation log has no row after it. An open stream asks this four times a
     * second, and a poll that finds nothing is not an observation of the store:
     * it records no Spans. A false answer says only that `batch` has to be read.
     */
    unchanged(grant: ProfileGrant, { after, publicGeneration }: FeedRange) {
      const { value, marker } = inspect(
        grant,
        (lease, { scope }) =>
          scope.kind !== "deleted" &&
          readPublicPosition(lease).generation === publicGeneration,
        false,
      );
      return value.kind === "selected" && value.data && marker.seq === after;
    },
    batch(grant: ProfileGrant, range: FeedRange) {
      return prepare<FeedBatch>(grant, (lease, { profile, scope }) =>
        readFeedBatch(lease, profile, scope, readFeedPosition(lease), range),
      );
    },
    /**
     * A legacy stream of an unscoped credential ends because its Profile was
     * deleted. Candidate 15 audits that cut as the credential's own refusal:
     * action authenticate, detail profile_deleted, the deleted Profile, once per
     * actor and minute. A scoped credential is revoked by the deletion and is
     * cut (and audited) as revoked instead, so it writes nothing here.
     */
    auditProfileDeletedCut(grant: ProfileGrant) {
      const time = now();
      const { value } = store.readCut((lease) => {
        const resolved = grants.resolve(lease, grant, time);
        if (resolved === null || resolved.authority.kind !== "allowed")
          return null;
        const { credential, profile: scope } = resolved.authority;
        return scope?.kind === "deleted" && credential.profile === null
          ? { actor: credentialActor(credential), profile: resolved.profile }
          : null;
      }, quiet);
      if (value !== null)
        auditReadRefusal(
          store,
          { action: "authenticate", ...value, time },
          refused("profile_deleted"),
        );
    },
  };
}

import type { ProfileId } from "@todo/domain";
import { measureSpan } from "@todo/profiler";
import { type Store, withWriter } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { type Actor, anonymousActor, credentialActor } from "./actor.ts";
import {
  type AuthAttempt,
  authRejected,
  repeatedAuthRejection,
} from "./audit.ts";
import { credentialForId, credentialForSecret } from "./credentials.ts";
import {
  type AuthObservation,
  type AuthRefusal,
  credentialPattern,
  isExpired,
  refused,
} from "./model.ts";
import { classifyProfile, hasProfileId } from "./profiles.ts";

type Access =
  | { readonly kind: "owner" | "discovery" }
  | { readonly kind: "read" | "write"; readonly profile: ProfileId };

type CredentialLookup =
  | { readonly kind: "secret"; readonly secret: string }
  | { readonly kind: "verified_id"; readonly id: string };

export function resolveAuthority(
  reader: ReadLease,
  lookup: CredentialLookup,
  access: Access,
  now: number,
  observe?: (sample: AuthObservation) => void,
) {
  return measureSpan(
    () => checkAuthority(reader, lookup, access, now),
    (interval, result) =>
      observe?.({
        stage: "authentication",
        ...interval,
        outcome: result.kind === "allowed" ? "completed" : "refused",
      }),
  );
}

function checkAuthority(
  reader: ReadLease,
  lookup: CredentialLookup,
  access: Access,
  now: number,
) {
  const denied = (
    detail: Exclude<AuthRefusal["detail"], "sign_in_locked">,
    actor: Actor = anonymousActor,
  ) => ({ kind: "denied", refusal: refused(detail), actor }) as const;
  if (lookup.kind === "secret" && !credentialPattern.test(lookup.secret))
    return denied("invalid_credential");
  const credential =
    lookup.kind === "secret"
      ? credentialForSecret(reader, lookup.secret)
      : credentialForId(reader, lookup.id);
  if (
    credential === null ||
    (lookup.kind === "secret" &&
      (credential.kind === "session") !== lookup.secret.startsWith("ses_"))
  )
    return denied("invalid_credential");
  // The credential is known from here on, so a refusal names who it was.
  const actor = credentialActor(credential);
  if (credential.revoked_at !== null) return denied("revoked", actor);
  if (isExpired(credential, now)) return denied("expired", actor);
  if (access.kind === "owner" && credential.kind !== "session")
    return denied("owner_required", actor);
  if (
    (access.kind === "read" || access.kind === "write") &&
    credential.profile !== null &&
    credential.profile !== access.profile
  )
    return denied("profile_scope", actor);
  if (access.kind === "write" && credential.scope !== "read-write")
    return denied("write_scope", actor);

  const profile =
    "profile" in access ? classifyProfile(reader, access.profile) : null;
  noteCredentialUse(reader, credential.id, now);
  return { kind: "allowed", credential, profile } as const;
}

// Told once per authentication that was allowed, never for a refusal. The
// listener cannot change the answer.
function noteCredentialUse(reader: ReadLease, id: string, now: number) {
  try {
    reader.credentialUsed?.(id, now);
  } catch {
    // The caller's listener failed; the authorization decision stands.
  }
}

export function auditReadRefusal(
  store: Store,
  attempt: AuthAttempt,
  refusal: AuthRefusal,
) {
  const cut = store.readCut((reader) => {
    const profile =
      attempt.profile !== null && hasProfileId(reader, attempt.profile)
        ? attempt.profile
        : null;
    const event = { ...attempt, profile };
    return {
      event,
      repeat: repeatedAuthRejection(reader, event, refusal.detail),
    };
  });
  if (!cut.value.repeat)
    withWriter(store, (writer) =>
      authRejected(writer, cut.value.event, refusal.detail),
    );
}

export function authorizationSpans(
  observe?: (sample: AuthObservation) => void,
) {
  const samples: AuthObservation[] = [];
  return {
    collect:
      observe === undefined
        ? undefined
        : (sample: AuthObservation) => {
            samples.push(sample);
          },
    deliver() {
      for (const sample of samples.splice(0)) {
        try {
          const result: unknown = observe?.(sample);
          if (result instanceof Promise) void result.catch(() => undefined);
        } catch {
          // The observer cannot replace the authorization decision.
        }
      }
    },
  };
}

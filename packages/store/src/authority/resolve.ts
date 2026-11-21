import { Profile, type ProfileId } from "@todo/domain";
import { measureSpan } from "@todo/profiler";
import { Schema } from "effect";
import { type Store, withWriter } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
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
  refused,
} from "./model.ts";

type Access =
  | { readonly kind: "owner" }
  | { readonly kind: "read" | "write"; readonly profile: ProfileId };

type CredentialLookup =
  | { readonly kind: "secret"; readonly secret: string }
  | { readonly kind: "verified_id"; readonly id: string };

const decodeProfile = Schema.decodeUnknownSync(Profile);

export function profileById(reader: ReadLease, id: ProfileId) {
  const [row] = reader.all(
    "SELECT id, name, created_at, updated_at FROM profiles WHERE id = ?",
    id,
  );
  return row === undefined ? null : decodeProfile(row);
}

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
    actor = "anonymous",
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
  if (credential.revoked_at !== null) return denied("revoked", credential.id);
  if (Date.parse(credential.expires_at) <= now)
    return denied("expired", credential.id);
  if (access.kind === "owner" && credential.kind !== "session")
    return denied("owner_required", credential.id);
  if (
    access.kind !== "owner" &&
    credential.profile !== null &&
    credential.profile !== access.profile
  )
    return denied("profile_scope", credential.id);
  if (access.kind === "write" && credential.scope !== "read-write")
    return denied("write_scope", credential.id);

  const profile =
    access.kind === "owner" ? null : profileById(reader, access.profile);
  return { kind: "allowed", credential, profile } as const;
}

export function auditReadRefusal(
  store: Store,
  attempt: AuthAttempt,
  refusal: AuthRefusal,
) {
  const cut = store.readCut((reader) => {
    const profile =
      attempt.profile !== null && profileById(reader, attempt.profile)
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

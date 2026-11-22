import type { CredentialInfo } from "@todo/domain/credentials";
import type { ActorKind } from "@todo/domain/history";

/**
 * Who wrote an Operation log row, as known when it is written. `id` is the
 * row's `actor` column (a credential id, or one of the literals below). `kind`
 * and `label` are recorded beside it, so a Token deleted or renamed later keeps
 * the name it had.
 */
export interface Actor {
  readonly id: string;
  readonly kind: ActorKind;
  /** A Token's name; present for `token` only. */
  readonly label?: string;
}

/** The actor of a credential that authenticated, read from the credential. */
export function credentialActor(
  credential: Pick<CredentialInfo, "id" | "kind" | "name">,
): Actor {
  return credential.kind === "token" && credential.name !== null
    ? { id: credential.id, kind: "token", label: credential.name }
    : { id: credential.id, kind: credential.kind };
}

/** A refusal that found no credential at all. */
export const anonymousActor: Actor = { id: "anonymous", kind: "anonymous" };
/** The Owner acting without a Session: first setup, sign-in, passphrase reset, Restore. */
export const ownerActor: Actor = { id: "owner", kind: "owner" };
export const schedulerActor: Actor = { id: "scheduler", kind: "scheduler" };
/** The Owner's Restore of a Snapshot; its row keeps the literal `snapshot-restore`. */
export const restoreActor: Actor = { id: "snapshot-restore", kind: "owner" };

/**
 * A trusted Store caller that names an actor without a credential (tests). It
 * records no kind, exactly as a row written before the kind existed.
 */
export const namedActor = (id: string): Actor => ({ id, kind: "unknown" });

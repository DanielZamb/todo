import { Instant, type ProfileId } from "@todo/domain";
import type { AuthAttemptRejected } from "@todo/domain/history";
import { Schema } from "effect";

type AuthDetail = AuthAttemptRejected["detail"];

export type AuthRefusal =
  | {
      readonly kind: "auth_refused";
      readonly detail: Exclude<AuthDetail, "sign_in_locked">;
    }
  | {
      readonly kind: "auth_refused";
      readonly detail: "sign_in_locked";
      readonly lockedUntil: Instant;
    };

export const refused = (
  detail: Exclude<AuthDetail, "sign_in_locked">,
): AuthRefusal => ({ kind: "auth_refused", detail });

export interface ProfileAccess {
  readonly credential: string;
  readonly profile: ProfileId;
}

export interface AuthorityOptions {
  readonly now?: () => number;
  readonly observe?: (sample: AuthObservation) => void;
  /**
   * Called strictly after a new Session or Access Token commits, with its
   * parsed expiry timestamp in milliseconds. Must be synchronous and cheap;
   * a throw is contained and cannot alter the committed issuance.
   */
  readonly onCredentialIssued?: ((expiresAtMs: number) => void) | undefined;
}

/**
 * Invokes `listener` strictly post-commit when `expiresAt` parses to a finite
 * millisecond timestamp. Contained so a failing wake never fails issuance.
 */
export function notifyCredentialIssued(
  listener: ((expiresAtMs: number) => void) | undefined,
  expiresAt: string,
): void {
  if (!listener) return;
  const at = Date.parse(expiresAt);
  if (!Number.isFinite(at)) return;
  try {
    listener(at);
  } catch {
    // A cleanup wake listener cannot alter a committed credential issuance.
  }
}

export interface AuthObservation {
  readonly stage: "authentication";
  readonly start_ms: number;
  readonly duration_ms: number;
  readonly outcome: "completed" | "refused" | "failed";
}

export const credentialPattern = /^(ses|tok)_[a-f0-9]{64}$/;

const decodeInstant = Schema.decodeUnknownSync(Instant);

export function instant(time: number): Instant {
  return decodeInstant(new Date(time).toISOString());
}

/**
 * Whether a credential's expiry has been reached: its `expires_at` Instant is
 * at or before `now` (milliseconds). The one owner of the rule: the answer
 * `expired` to a bearer, the prune of expired credentials and the refusal of a
 * Token issued already expired all ask it. An Instant may carry any number of
 * fractional digits, so the comparison is of times, not of text ("...:00.5Z"
 * sorts before "...:00Z" but is later). An expiry that does not parse is never
 * reached, as in candidate 15.
 */
export function isExpired(
  credential: { readonly expires_at: string },
  now: number,
): boolean {
  return Date.parse(credential.expires_at) <= now;
}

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

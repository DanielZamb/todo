import { Schema } from "effect";
import { ProfileId } from "../entities/ids.ts";
import { Instant } from "../entities/time.ts";
import { ActorKind, AuthAction, AuthAttemptRejected } from "./entries.ts";
import { ActorId, Sequence } from "./sequence.ts";

/** How many refusals one page holds at most, and when nothing is asked. */
export const authRejectionLimits = { page: 200, default: 50 } as const;

/**
 * One refused sign-in or access attempt, read from its `AuthAttemptRejected`
 * row. `profile` is the Profile the request named, or null when it named none
 * (a sign-in). A credential the server does not know is `anonymous`.
 */
export const AuthRejection = Schema.Struct({
  seq: Sequence,
  occurred_at: Instant,
  action: AuthAction,
  detail: AuthAttemptRejected.fields.detail,
  actor: ActorId,
  actor_kind: ActorKind,
  actor_label: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      description: "A Token's name when the attempt was refused.",
    }),
  ),
  profile: Schema.NullOr(ProfileId),
}).annotate({ identifier: "AuthRejection" });
export type AuthRejection = typeof AuthRejection.Type;

/** Newest first. `next_before` is what `before` takes for the older page, or null at the end. */
export const AuthRejectionPage = Schema.Struct({
  rejections: Schema.Array(AuthRejection),
  next_before: Schema.NullOr(Sequence),
});
export type AuthRejectionPage = typeof AuthRejectionPage.Type;

export const AuthRejectionQuery = Schema.Struct({
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isBetween({ minimum: 1, maximum: authRejectionLimits.page }),
    ),
  ),
  before: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
});
export type AuthRejectionQuery = typeof AuthRejectionQuery.Type;

import { Instant, ProfileId } from "@todo/domain";
import { Schema } from "effect";
import { operationPositionField } from "../history/position.ts";
import {
  InstantInput,
  inputLimits,
  NonEmptyNameInput,
} from "../task/input-limits.ts";
export const AccessScope = Schema.Literals(["read-only", "read-write"]);
export type AccessScope = typeof AccessScope.Type;
export const CredentialInfo = Schema.Struct({
  id: Schema.NonEmptyString,
  kind: Schema.Literals(["session", "token"]),
  name: Schema.NullOr(Schema.NonEmptyString),
  profile: Schema.NullOr(ProfileId),
  scope: AccessScope,
  created_at: Instant,
  expires_at: Instant,
  revoked_at: Schema.NullOr(Instant),
});
export type CredentialInfo = typeof CredentialInfo.Type;

export const TokenOptions = Schema.Struct({
  name: NonEmptyNameInput,
  profile: Schema.NullOr(ProfileId),
  scope: AccessScope,
  expires_at: Schema.optional(InstantInput),
});
export type TokenOptions = typeof TokenOptions.Type;

export const Passphrase = Schema.Struct({
  passphrase: Schema.NonEmptyString.check(
    Schema.isMaxLength(inputLimits.passphrase),
  ),
});
export const IssuedCredential = Schema.Struct({
  ...operationPositionField,
  ...CredentialInfo.fields,
  credential: Schema.String,
});

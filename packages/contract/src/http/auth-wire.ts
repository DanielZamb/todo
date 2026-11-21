import { CredentialInfo } from "@todo/domain/credentials";
import { Schema } from "effect";
import { operationPositionField } from "../history/position.ts";
import { inputLimits } from "../task/input-limits.ts";

export {
  AccessScope,
  CredentialInfo,
  TokenOptions,
} from "@todo/domain/credentials";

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

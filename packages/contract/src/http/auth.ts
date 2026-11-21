import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import {
  CredentialInfo,
  IssuedCredential,
  Passphrase,
  TokenOptions,
} from "./auth-wire.ts";
import {
  Forbidden,
  InternalError,
  TooManySignIns,
  Unauthorized,
} from "./errors.ts";
import { Authorization } from "./middleware.ts";
export const SignIn = HttpApiGroup.make("signIn").add(
  HttpApiEndpoint.post("signIn", "/auth/sessions", {
    payload: Passphrase,
    success: IssuedCredential,
    error: [Unauthorized, TooManySignIns, InternalError],
  }),
);
export const Credentials = HttpApiGroup.make("credentials")
  .add(
    HttpApiEndpoint.delete("signOut", "/auth/session", {
      error: [Forbidden, InternalError],
    }),
    HttpApiEndpoint.post("issueToken", "/auth/tokens", {
      payload: TokenOptions,
      success: IssuedCredential,
      error: [Forbidden, InternalError],
    }),
    HttpApiEndpoint.get("listTokens", "/auth/tokens", {
      success: Schema.Array(CredentialInfo),
      error: [Forbidden, InternalError],
    }),
    HttpApiEndpoint.delete("revokeToken", "/auth/tokens/:name", {
      params: { name: Schema.NonEmptyString },
      error: [Forbidden, InternalError],
    }),
  )
  .middleware(Authorization);

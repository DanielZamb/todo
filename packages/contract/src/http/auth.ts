import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import {
  CredentialInfo,
  IssuedCredential,
  Passphrase,
  TokenOptions,
} from "./auth-wire.ts";
import {
  Forbidden,
  InternalError,
  QueryRejected,
  TooManySignIns,
  Unauthorized,
} from "./errors.ts";
import { Authorization, RequestDecoding } from "./middleware.ts";
export const SignIn = HttpApiGroup.make("signIn").add(
  HttpApiEndpoint.post("signIn", "/auth/sessions", {
    payload: Passphrase,
    success: IssuedCredential,
    error: [QueryRejected, Unauthorized, TooManySignIns, InternalError],
  }).middleware(RequestDecoding),
);
const ownerErrors = [QueryRejected, Forbidden, InternalError];
export const Credentials = HttpApiGroup.make("credentials")
  .add(
    HttpApiEndpoint.delete("signOut", "/auth/session", {
      error: ownerErrors,
    }),
    HttpApiEndpoint.get("whoami", "/auth/session", {
      success: HttpApiSchema.WithHeaders(CredentialInfo, {
        "cache-control": Schema.Literal("no-store"),
      }),
      error: [QueryRejected, InternalError],
    }),
    HttpApiEndpoint.post("issueToken", "/auth/tokens", {
      payload: TokenOptions,
      success: IssuedCredential,
      error: ownerErrors,
    }).middleware(RequestDecoding),
    HttpApiEndpoint.get("listTokens", "/auth/tokens", {
      success: Schema.Array(CredentialInfo),
      error: ownerErrors,
    }),
    HttpApiEndpoint.delete("revokeToken", "/auth/tokens/:name", {
      params: { name: Schema.NonEmptyString },
      error: ownerErrors,
    }).middleware(RequestDecoding),
  )
  .middleware(Authorization);

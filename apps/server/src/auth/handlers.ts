import {
  Authorization,
  BearerCredential,
  CredentialInfo,
  IssuedCredential,
  RequestDecoding,
  TodoApi,
  TooManySignIns,
  Unauthorized,
} from "@todo/contract";
import type { Authority, AuthRefusal } from "@todo/store";
import { Effect, Layer, Redacted, Schema } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiMiddleware } from "effect/http-api";
import { accessError, storageFailure } from "../http/errors.ts";
import { type HttpSpans, httpSpans, noteBearer } from "../http/tracing.ts";
import { invalidRequest } from "../http/validation.ts";

function signInRefusal(refusal: AuthRefusal) {
  if (refusal.detail === "sign_in_locked") {
    return new TooManySignIns({
      message: `Sign-in is locked after 10 wrong passphrases until ${refusal.lockedUntil}. Wait, or run todo reset-passphrase on this Mac.`,
      locked_until: refusal.lockedUntil,
    });
  }
  if (refusal.detail === "sign_in_busy") {
    return new TooManySignIns({
      message: "Too many sign-in attempts are in progress. Retry in a moment.",
      locked_until: null,
    });
  }
  return new Unauthorized({ message: refusal.detail });
}

function owner<A extends { readonly kind: string }>(
  operation: (credential: string) => A | AuthRefusal,
) {
  return Effect.gen(function* () {
    const credential = yield* BearerCredential;
    const value = yield* Effect.try({
      try: () => operation(credential),
      catch: storageFailure,
    });
    if (isAuthRefusal(value)) return yield* Effect.fail(accessError(value));
    return value;
  });
}

const isAuthRefusal = <A extends { readonly kind: string }>(
  value: A | AuthRefusal,
): value is AuthRefusal => value.kind === "auth_refused";

export const authorityHttpMiddleware = Layer.merge(
  Layer.succeed(
    Authorization,
    Authorization.of({
      bearer: (effect, { credential }) =>
        Effect.suspend(() => {
          const secret = Redacted.value(credential);
          noteBearer(secret);
          return Effect.provideService(effect, BearerCredential, secret);
        }),
    }),
  ),
  HttpApiMiddleware.layerSchemaErrorTransform(RequestDecoding, (error) =>
    Effect.fail(invalidRequest(error.kind)),
  ),
);

export function authorityHttpHandlers(
  authority: Pick<
    Authority,
    | "signIn"
    | "signOut"
    | "whoami"
    | "issueToken"
    | "listTokens"
    | "revokeToken"
  >,
  spans: HttpSpans = httpSpans(),
) {
  return Layer.merge(
    HttpApiBuilder.group(TodoApi, "signIn", (handlers) =>
      handlers.handle("signIn", ({ payload }) =>
        Effect.gen(function* () {
          const result = yield* Effect.tryPromise({
            try: () => authority.signIn(payload.passphrase),
            catch: storageFailure,
          });
          if (result.kind === "auth_refused")
            return yield* Effect.fail(signInRefusal(result));
          return result.issued;
        }).pipe(spans.encode(IssuedCredential)),
      ),
    ),
    HttpApiBuilder.group(TodoApi, "credentials", (handlers) =>
      handlers
        .handle("signOut", () => owner(authority.signOut).pipe(Effect.asVoid))
        .handle("whoami", () =>
          Effect.gen(function* () {
            const credential = yield* BearerCredential;
            const value = yield* Effect.try({
              try: () => authority.whoami(credential),
              catch: storageFailure,
            });
            if (isAuthRefusal(value)) {
              return yield* Effect.fail(
                new Unauthorized({ message: value.detail }),
              );
            }
            return value.credential;
          }).pipe(
            spans.encode(CredentialInfo),
            Effect.map((response) =>
              HttpServerResponse.setHeader(
                response,
                "cache-control",
                "no-store",
              ),
            ),
          ),
        )
        .handle("issueToken", ({ payload }) =>
          owner((credential) => authority.issueToken(credential, payload)).pipe(
            Effect.map(({ issued, position }) => ({
              ...issued,
              operation_position: position,
            })),
            spans.encode(IssuedCredential),
          ),
        )
        .handle("listTokens", () =>
          owner(authority.listTokens).pipe(
            Effect.map((value) => value.tokens),
            spans.encode(Schema.Array(CredentialInfo)),
          ),
        )
        .handle("revokeToken", ({ params }) =>
          owner((credential) =>
            authority.revokeToken(credential, params.name),
          ).pipe(Effect.asVoid),
        ),
    ),
  ).pipe(Layer.provide(authorityHttpMiddleware));
}

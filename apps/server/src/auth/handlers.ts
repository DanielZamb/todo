import {
  Authorization,
  BadRequest,
  BearerCredential,
  Forbidden,
  InternalError,
  RequestDecoding,
  TodoApi,
  TooManySignIns,
  Unauthorized,
} from "@todo/contract";
import type { Authority, AuthRefusal } from "@todo/store";
import { Effect, Layer, Redacted } from "effect";
import { HttpApiBuilder, HttpApiMiddleware } from "effect/http-api";

const storageFailure = () =>
  new InternalError({ message: "Storage operation failed" });

function ownerRefusal(refusal: AuthRefusal) {
  const { detail } = refusal;
  if (
    detail === "owner_required" ||
    detail === "profile_scope" ||
    detail === "write_scope"
  )
    return new Forbidden({ message: detail });
  return new Unauthorized({ message: detail });
}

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
    if (isAuthRefusal(value)) return yield* Effect.fail(ownerRefusal(value));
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
        Effect.provideService(
          effect,
          BearerCredential,
          Redacted.value(credential),
        ),
    }),
  ),
  HttpApiMiddleware.layerSchemaErrorTransform(RequestDecoding, (error) =>
    Effect.fail(
      new BadRequest({
        message: `Invalid request ${error.kind.toLowerCase()}; check the endpoint schema and retry.`,
      }),
    ),
  ),
);

export function authorityHttpHandlers(
  authority: Pick<
    Authority,
    "signIn" | "signOut" | "issueToken" | "listTokens" | "revokeToken"
  >,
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
        }),
      ),
    ),
    HttpApiBuilder.group(TodoApi, "credentials", (handlers) =>
      handlers
        .handle("signOut", () => owner(authority.signOut).pipe(Effect.asVoid))
        .handle("issueToken", ({ payload }) =>
          owner((credential) => authority.issueToken(credential, payload)).pipe(
            Effect.map(({ issued, position }) => ({
              ...issued,
              operation_position: position,
            })),
          ),
        )
        .handle("listTokens", () =>
          owner(authority.listTokens).pipe(Effect.map((value) => value.tokens)),
        )
        .handle("revokeToken", ({ params }) =>
          owner((credential) =>
            authority.revokeToken(credential, params.name),
          ).pipe(Effect.asVoid),
        ),
    ),
  ).pipe(Layer.provide(authorityHttpMiddleware));
}

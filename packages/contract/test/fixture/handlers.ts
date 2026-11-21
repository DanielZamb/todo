import {
  Authorization,
  BadRequest,
  BearerCredential,
  CONTRACT_ID,
  CONTRACT_MAJOR,
  Conflict,
  Forbidden,
  InternalError,
  InvalidTask,
  NotFound,
  ProfileNotFound,
  RequestDecoding,
  SearchTooBroadResponse,
  TodoApi,
  TooManySignIns,
  Unauthorized,
  ValidationHistory,
} from "@todo/contract";
import { Effect, Layer, Redacted, Schema } from "effect";
import { HttpApiBuilder, HttpApiMiddleware } from "effect/http-api";
import { history, instant, newTask, session, task, token } from "./data.ts";

const missingProfile = Schema.decodeUnknownSync(ProfileNotFound)({
  code: "not_found",
  message: "Profile not found; choose a Profile from GET /profiles",
  exit_code: 3,
  exit_meaning: "not found or auth missing",
  generated_at: instant,
});
const searchTooBroad = Schema.decodeUnknownSync(SearchTooBroadResponse)({
  code: "search_too_broad",
  message: "Narrow the search",
  exit_code: 2,
  exit_meaning: "validation or usage",
  generated_at: instant,
});

function withProfile<A, E, R>(profile: string, effect: Effect.Effect<A, E, R>) {
  return Effect.gen(function* () {
    const credential = yield* BearerCredential;
    if (credential === "fixture-scoped" && profile !== "work")
      return yield* new Forbidden({ message: "profile_scope" });
    if (profile !== "work") return yield* Effect.fail(missingProfile);
    return yield* effect;
  });
}

const auth = Layer.succeed(
  Authorization,
  Authorization.of({
    bearer: (effect, { credential }) => {
      const secret = Redacted.value(credential);
      return secret === "fixture-session" || secret === "fixture-scoped"
        ? Effect.provideService(effect, BearerCredential, secret)
        : Effect.fail(new Unauthorized({ message: "invalid_credential" }));
    },
  }),
);

const decoding = HttpApiMiddleware.layerSchemaErrorTransform(
  RequestDecoding,
  (error) =>
    Effect.fail(
      new BadRequest({
        message: `Invalid request ${error.kind.toLowerCase()}; check the endpoint schema and retry.`,
      }),
    ),
);
const validation = Layer.succeed(ValidationHistory, (effect) => effect);

const owner = Effect.flatMap(BearerCredential, (credential) =>
  credential === "fixture-session"
    ? Effect.void
    : Effect.fail(new Forbidden({ message: "owner_required" })),
);

export const fixtureHandlers = (fingerprint: string = CONTRACT_ID) =>
  Layer.mergeAll(
    HttpApiBuilder.group(TodoApi, "system", (handlers) =>
      handlers.handle("health", () =>
        Effect.succeed({
          service: "todo-server",
          build: "contract-fixture",
          contract: fingerprint,
          contract_major: CONTRACT_MAJOR,
        }),
      ),
    ),
    HttpApiBuilder.group(TodoApi, "signIn", (handlers) =>
      handlers.handle("signIn", ({ payload }) => {
        if (payload.passphrase === "fixture-passphrase")
          return Effect.succeed(session);
        if (payload.passphrase === "fixture-busy")
          return Effect.fail(
            new TooManySignIns({
              message: "Retry in a moment",
              locked_until: null,
            }),
          );
        return Effect.fail(new Unauthorized({ message: "invalid_passphrase" }));
      }),
    ),
    HttpApiBuilder.group(TodoApi, "credentials", (handlers) =>
      handlers
        .handle("signOut", () => owner)
        .handle("listTokens", () => Effect.as(owner, [token]))
        .handle("issueToken", ({ payload }) =>
          Effect.as(owner, {
            ...token,
            name: payload.name,
            profile: payload.profile,
            scope: payload.scope,
            credential: "fixture-token",
          }),
        )
        .handle("revokeToken", ({ params }) =>
          Effect.andThen(
            owner,
            params.name === "Automation"
              ? Effect.void
              : Effect.fail(new Unauthorized({ message: "invalid_request" })),
          ),
        ),
    ),
    HttpApiBuilder.group(TodoApi, "tasks", (handlers) =>
      handlers
        .handle("list", ({ params, query }) =>
          withProfile(
            params.profile,
            Effect.gen(function* () {
              if (query.text === "too broad")
                return yield* Effect.fail(searchTooBroad);
              if (query.text === "storage failure")
                return yield* new InternalError({
                  message: "Storage operation failed",
                });
              return [task];
            }),
          ),
        )
        .handle("show", ({ params }) =>
          withProfile(
            params.profile,
            params.task === "task-1"
              ? Effect.succeed(task)
              : Effect.fail(new NotFound({ message: "Task not found" })),
          ),
        )
        .handle("create", ({ params, payload }) =>
          withProfile(
            params.profile,
            Effect.gen(function* () {
              if (payload.title === "Allocated Task id collision")
                return yield* new Conflict({ latest: null });
              if (payload.external_id === "already-taken") {
                return yield* new InvalidTask({
                  message: "External id already exists",
                  details: {
                    external_id: payload.external_id,
                    profile_id: params.profile,
                  },
                });
              }
              return { ...newTask, title: payload.title };
            }),
          ),
        )
        .handle("edit", ({ params, payload }) =>
          withProfile(
            params.profile,
            params.task === "unreadable"
              ? Effect.fail(new Conflict({ latest: null }))
              : payload.from_version !== 2
                ? Effect.fail(new Conflict({ latest: task }))
                : Effect.succeed({
                    ...task,
                    title: payload.changes.title ?? task.title,
                    version: payload.from_version,
                  }),
          ),
        )
        .handle("transition", ({ params, payload }) =>
          withProfile(
            params.profile,
            payload.from_version !== 2
              ? Effect.fail(new Conflict({ latest: task }))
              : Effect.succeed({
                  ...task,
                  version: payload.from_version,
                  status: "done" as const,
                }),
          ),
        )
        .handle("delete", ({ params, query }) =>
          withProfile(
            params.profile,
            query.from_version !== 2
              ? Effect.fail(new Conflict({ latest: task }))
              : Effect.succeed({
                  ...task,
                  version: query.from_version,
                  dry_run: query.dry_run ?? false,
                }),
          ),
        ),
    ),
    HttpApiBuilder.group(TodoApi, "reads", (handlers) =>
      handlers.handle("history", ({ params }) =>
        withProfile(
          params.profile,
          Effect.succeed(params.task === "task-1" ? history : []),
        ),
      ),
    ),
  ).pipe(Layer.provide(Layer.mergeAll(auth, decoding, validation)));

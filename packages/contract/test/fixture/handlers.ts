import {
  Authorization,
  BadRequest,
  BearerCredential,
  CONTRACT_ID,
  CONTRACT_MAJOR,
  CreateConflict,
  Forbidden,
  InternalError,
  InvalidTask,
  NotFound,
  ProfileNotFound,
  RequestDecoding,
  SearchTooBroadResponse,
  TaskConflict,
  TodoApi,
  TooManySignIns,
  Unauthorized,
  ValidationHistory,
} from "@todo/contract";
import { CalendarDate, Instant } from "@todo/domain";
import { Effect, Layer, Redacted, Schema, Stream } from "effect";
import {
  HttpApiBuilder,
  type HttpApiError,
  HttpApiMiddleware,
  HttpApiSchema,
} from "effect/http-api";
import {
  actedHistory,
  diagnostics,
  history,
  instant,
  newTask,
  recordingCompare,
  recordingExport,
  recordingReceipt,
  recordingRunList,
  recordingShow,
  session,
  snapshot,
  task,
  token,
} from "./data.ts";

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

const invalidRequest = (error: HttpApiError.HttpApiSchemaError) =>
  Effect.fail(
    new BadRequest({
      message: `Invalid request ${error.kind.toLowerCase()}; check the endpoint schema and retry.`,
    }),
  );
const decoding = HttpApiMiddleware.layerSchemaErrorTransform(
  RequestDecoding,
  invalidRequest,
);
const validation = HttpApiMiddleware.layerSchemaErrorTransform(
  ValidationHistory,
  invalidRequest,
);

const owner = Effect.flatMap(BearerCredential, (credential) =>
  credential === "fixture-session"
    ? Effect.void
    : Effect.fail(new Forbidden({ message: "owner_required" })),
);
const unavailable = () =>
  Effect.fail(new InternalError({ message: "Storage operation failed" }));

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
        .handle("whoami", () =>
          Effect.map(BearerCredential, (credential) => {
            const { credential: _secret, ...sessionInfo } = session;
            return HttpApiSchema.withHeaders({
              headers: { "cache-control": "no-store" },
              body: credential === "fixture-session" ? sessionInfo : token,
            });
          }),
        )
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
        .handle("move", ({ params, payload }) =>
          withProfile(
            params.profile,
            Effect.succeed({
              ...task,
              profile_id: payload.destination_profile,
            }),
          ),
        )
        .handle("copy", ({ params, payload }) =>
          withProfile(
            params.profile,
            Effect.succeed({
              ...newTask,
              profile_id: payload.destination_profile,
            }),
          ),
        )
        .handle("revert", ({ params }) =>
          withProfile(params.profile, Effect.succeed(task)),
        )
        .handle("purge", ({ params, payload }) =>
          withProfile(
            params.profile,
            Effect.succeed(
              payload.dry_run
                ? {
                    status: "would_purge" as const,
                    dry_run: true as const,
                    generated_at: task.updated_at,
                  }
                : { status: "deleted" as const, generated_at: task.updated_at },
            ),
          ),
        )
        .handle("create", ({ params, payload }) =>
          withProfile(
            params.profile,
            Effect.gen(function* () {
              if (payload.title === "Allocated Task id collision")
                return yield* Effect.fail(
                  CreateConflict.make({ latest: null }),
                );
              if (payload.external_id === "already-taken") {
                return yield* new InvalidTask({
                  message: "external_id_conflict",
                });
              }
              return { ...newTask, title: payload.title };
            }),
          ),
        )
        .handle("edit", ({ params, payload }) =>
          withProfile(
            params.profile,
            Effect.gen(function* () {
              if (params.task !== "task-1")
                return yield* new NotFound({ message: "Task not found" });
              if (payload.from_version !== 2)
                return yield* Effect.fail(TaskConflict.make({ latest: task }));
              return {
                ...task,
                title: payload.changes.title ?? task.title,
                version: payload.from_version,
              };
            }),
          ),
        )
        .handle("createSeries", ({ params, payload }) =>
          withProfile(
            params.profile,
            Effect.succeed({ ...newTask, title: payload.task.title }),
          ),
        )
        .handle("editSeries", ({ params, payload }) =>
          withProfile(
            params.profile,
            Effect.succeed({
              ...task,
              title: payload.changes.title ?? task.title,
            }),
          ),
        )
        .handle("setRecurrence", ({ params, payload }) =>
          withProfile(
            params.profile,
            Effect.succeed({
              ...task,
              title: payload.changes.title ?? task.title,
            }),
          ),
        )
        .handle("skipOccurrence", ({ params }) =>
          withProfile(
            params.profile,
            Effect.succeed({ ...task, status: "cancelled" as const }),
          ),
        )
        .handle("transition", ({ params, payload }) =>
          withProfile(
            params.profile,
            payload.from_version !== 2
              ? Effect.fail(TaskConflict.make({ latest: task }))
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
            Effect.gen(function* () {
              if (params.task === "needs-confirmation")
                return yield* Effect.fail({
                  code: "has_dependencies",
                  message: "Confirm current Dependencies",
                  generated_at: Schema.decodeUnknownSync(Instant)(instant),
                  exit_code: 2,
                  exit_meaning: "validation or usage",
                  details: {
                    task_id: params.task,
                    dependencies: [
                      {
                        profile_id: params.profile,
                        blocker_id: task.id,
                        dependent_id: params.task,
                      },
                    ],
                    flag: "--with-dependencies",
                  },
                } as const);
              if (query.from_version !== 2)
                return yield* Effect.fail(TaskConflict.make({ latest: task }));
              return {
                ...task,
                version: query.from_version,
                dry_run: query.dry_run ?? false,
              };
            }),
          ),
        )
        .handle("depend", () =>
          Effect.fail(
            new InternalError({ message: "Storage operation failed" }),
          ),
        )
        .handle("undepend", () =>
          Effect.fail(
            new InternalError({ message: "Storage operation failed" }),
          ),
        )
        .handle("batchDepend", () =>
          Effect.fail(
            new InternalError({ message: "Storage operation failed" }),
          ),
        )
        .handle("graph", () =>
          Effect.fail(new NotFound({ message: "Task not found" })),
        )
        .handle("attach", unavailable)
        .handle("detach", unavailable)
        .handle("labelAttachment", unavailable)
        .handle("uploadAttachment", unavailable)
        .handle("attachmentImage", unavailable)
        .handle("attachMany", unavailable)
        .handle("batchEdit", unavailable)
        .handle("importTasks", unavailable),
    ),
    HttpApiBuilder.group(TodoApi, "reads", (handlers) =>
      handlers
        .handle("profiles", () => Effect.succeed([]))
        .handle("lookup", () => Effect.succeed([]))
        .handle("deleteProfile", unavailable)
        .handle("projects", () => Effect.succeed([]))
        .handle("tags", () => Effect.succeed([]))
        .handle("catalog", () =>
          Effect.succeed({
            unchanged: true as const,
            day: Schema.decodeUnknownSync(CalendarDate)("2026-06-01"),
            position: { generation: "initial", seq: 0 },
            stamp: "fixture",
          }),
        )
        .handle("view", ({ params, query }) =>
          Effect.succeed({
            name: params.view,
            now: query.now ?? Schema.decodeUnknownSync(Instant)(instant),
            groups: [],
          }),
        )
        .handle("quickAdd", ({ params, payload }) =>
          withProfile(
            params.profile,
            Effect.succeed({
              title: payload.text,
              due_at: null,
              scheduled_at: null,
              priority: "P3",
              tags: [],
              project: null,
            }),
          ),
        )
        .handle("history", ({ params }) =>
          withProfile(
            params.profile,
            Effect.succeed(params.task === "task-1" ? history : []),
          ),
        )
        .handle("historyWithActors", ({ params }) =>
          withProfile(
            params.profile,
            Effect.succeed(params.task === "task-1" ? actedHistory : []),
          ),
        ),
    ),
    HttpApiBuilder.group(TodoApi, "changes", (handlers) =>
      handlers.handle("stream", ({ params }) =>
        withProfile(
          params.profile,
          Effect.succeed(
            HttpApiSchema.withHeaders({
              headers: { "cache-control": "no-store" },
              body: Stream.succeed({ event: "ready", data: null }),
            }),
          ),
        ),
      ),
    ),
    HttpApiBuilder.group(TodoApi, "patches", (handlers) =>
      handlers.handle("stream", ({ params }) =>
        withProfile(
          params.profile,
          Effect.succeed(
            HttpApiSchema.withHeaders({
              headers: { "cache-control": "no-store" },
              body: Stream.succeed({
                event: "reset",
                data: { kind: "reset", reason: "cursor_invalid" },
              }),
            }),
          ),
        ),
      ),
    ),
    HttpApiBuilder.group(TodoApi, "diagnostics", (handlers) =>
      handlers
        .handle("read", () =>
          Effect.as(
            owner,
            HttpApiSchema.withHeaders({
              headers: { "cache-control": "no-store" },
              body: diagnostics,
            }),
          ),
        )
        .handle("authRejections", () =>
          Effect.as(
            owner,
            HttpApiSchema.withHeaders({
              headers: { "cache-control": "no-store" },
              body: { rejections: [], next_before: null },
            }),
          ),
        ),
    ),
    HttpApiBuilder.group(TodoApi, "profiler", (handlers) =>
      handlers
        .handle("ingest", () =>
          Effect.as(
            owner,
            HttpApiSchema.withHeaders({
              headers: { "cache-control": "no-store" },
              body: recordingReceipt,
            }),
          ),
        )
        .handle("runs", () =>
          Effect.as(
            owner,
            HttpApiSchema.withHeaders({
              headers: { "cache-control": "no-store" },
              body: recordingRunList,
            }),
          ),
        )
        .handle("show", () =>
          Effect.as(
            owner,
            HttpApiSchema.withHeaders({
              headers: { "cache-control": "no-store" },
              body: recordingShow,
            }),
          ),
        )
        .handle("export", () =>
          Effect.as(
            owner,
            HttpApiSchema.withHeaders({
              headers: { "cache-control": "no-store" },
              body: recordingExport,
            }),
          ),
        )
        .handle("compare", () =>
          Effect.as(
            owner,
            HttpApiSchema.withHeaders({
              headers: { "cache-control": "no-store" },
              body: recordingCompare,
            }),
          ),
        ),
    ),
    HttpApiBuilder.group(TodoApi, "snapshots", (handlers) =>
      handlers
        .handle("list", () =>
          Effect.as(owner, {
            snapshots: [snapshot],
            last_snapshot_at: snapshot.created_at,
          }),
        )
        .handle("create", ({ payload }) =>
          Effect.as(owner, { ...snapshot, reason: payload.reason }),
        )
        .handle("show", ({ params }) =>
          Effect.andThen(
            owner,
            params.snapshot === snapshot.id
              ? Effect.succeed(snapshot)
              : Effect.fail(
                  new NotFound({
                    message: "Snapshot not found; run todo snapshot list",
                  }),
                ),
          ),
        )
        .handle("restore", ({ params, payload }) =>
          Effect.andThen(
            owner,
            params.snapshot === snapshot.id
              ? Effect.succeed({
                  id: snapshot.id,
                  dry_run: payload.dry_run,
                  seq_before: 9,
                  seq_after: 7,
                  seq_delta: -2,
                  task_counts: [
                    { profile: "work", name: "Work", before: 3, after: 2 },
                  ],
                  safety_snapshot: payload.dry_run ? null : snapshot,
                  generation: "fixture-generation",
                })
              : Effect.fail(
                  new NotFound({
                    message: "Snapshot not found; run todo snapshot list",
                  }),
                ),
          ),
        )
        .handle("prune", ({ payload }) =>
          Effect.as(owner, {
            dry_run: payload.dry_run,
            removed: [snapshot],
            retained: 1,
          }),
        ),
    ),
  ).pipe(Layer.provide(Layer.mergeAll(auth, decoding, validation)));

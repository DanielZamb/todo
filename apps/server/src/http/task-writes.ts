import {
  BearerCredential,
  CreateConflict,
  DependencyRejected,
  exitStatus,
  InvalidTask,
  InvalidTaskInput,
  NotFound,
  TaskConflict,
  TaskWrite,
  TodoApi,
} from "@todo/contract";
import {
  createSeries,
  createTask,
  deleteTask,
  editSeries,
  editTask,
  Instant,
  type ProfileId,
  setRecurrence,
  skipOccurrence,
  type TaskAppend,
  TaskId,
  transitionTask,
} from "@todo/domain";
import type { Authority, AuthorizedAppendResult, Store } from "@todo/store";
import { Effect, Schema } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import {
  accessError,
  missingProfile,
  missingTask,
  storage,
  storageFailure,
} from "./errors.ts";
import {
  type HttpSpans,
  noteExpectedRefusal,
  noteTaskOperation,
  type RecurrenceOperation,
} from "./tracing.ts";

const decodeTaskId = Schema.decodeUnknownSync(TaskId);
const instant = Schema.decodeUnknownSync(Instant);
const encodeDependencyRefusal =
  HttpServerResponse.schemaJson(DependencyRejected);
const encodeCreateConflict = HttpServerResponse.schemaJson(CreateConflict);
const encodeTaskConflict = HttpServerResponse.schemaJson(TaskConflict);
const encodeNotFound = HttpServerResponse.schemaJson(NotFound);
const encodeInvalidTask = HttpServerResponse.schemaJson(InvalidTaskInput);

export function taskWriteHandlers({
  authority,
  store,
  spans,
  wake,
}: {
  readonly authority: Authority;
  readonly store: Store;
  readonly spans: HttpSpans;
  readonly wake?: () => void;
}) {
  function append(
    profile: ProfileId,
    command: (
      append: TaskAppend<AuthorizedAppendResult>,
    ) => Promise<AuthorizedAppendResult>,
    operation?: RecurrenceOperation,
  ) {
    return Effect.gen(function* () {
      if (operation) noteTaskOperation(operation);
      const credential = yield* BearerCredential;
      return yield* Effect.tryPromise({
        try: () => {
          const { marker } = store.readCut(() => undefined);
          return command((command) =>
            authority.append(
              {
                credential,
                profile,
                generation: marker.generation,
                occurredAt: instant(new Date().toISOString()),
                command,
                observe: spans.observe,
              },
              wake,
            ),
          );
        },
        catch: storageFailure,
      });
    });
  }

  function respond(
    result: AuthorizedAppendResult,
    target?: { profile: ProfileId; task: TaskId },
    absentSeriesProfile = false,
  ) {
    return Effect.gen(function* () {
      switch (result.kind) {
        case "auth_refused":
          return yield* Effect.fail(accessError(result));
        case "profile_deleted":
          return yield* Effect.fail(missingProfile());
        case "profile_absent":
          if (absentSeriesProfile) {
            noteExpectedRefusal();
            return yield* Effect.fail(storageFailure());
          }
          if (!target) return yield* Effect.fail(missingProfile());
          return yield* encodeNotFound(missingTask(target.task), {
            status: 404,
          }).pipe(Effect.orDie);
        case "Failed":
        case "Unchanged":
          return yield* Effect.fail(storageFailure());
        case "Conflict": {
          if (result.latest === null && target)
            return yield* missingTarget(target);
          const conflict = { _tag: "Conflict", ...exitStatus(4) } as const;
          return yield* (
            result.latest === null
              ? encodeCreateConflict(
                  { ...conflict, latest: null },
                  { status: 409 },
                )
              : encodeTaskConflict(
                  { ...conflict, latest: result.latest },
                  { status: 409 },
                )
          ).pipe(Effect.orDie);
        }
        case "Refused": {
          if (result.dependency_error)
            return yield* encodeDependencyRefusal(result.dependency_error, {
              status: 422,
            }).pipe(Effect.orDie);
          if (result.reason === "profile_mismatch") {
            if (!target) return yield* Effect.fail(missingProfile());
            return yield* missingTarget(target);
          }
          const message = "message" in result ? result.message : undefined;
          return yield* Effect.fail(
            new InvalidTask({ message: message ?? result.reason }),
          );
        }
        case "Preview": {
          const {
            task,
            removed_dependencies,
            affected_versions,
            dependency_fingerprint,
            confirm_from_version,
          } = result;
          return yield* encoded({
            ...task,
            removed_dependencies,
            affected_versions,
            dependency_fingerprint,
            confirm_from_version,
            dry_run: true,
          });
        }
        case "Committed": {
          const { task, dependency_warnings } = result;
          return yield* encoded({
            ...task,
            operation_position: result.position,
            ...(dependency_warnings ? { dependency_warnings } : {}),
            ...("dry_run" in result && result.dry_run === false
              ? {
                  dry_run: result.dry_run,
                  removed_dependencies: result.removed_dependencies,
                  affected_versions: result.affected_versions,
                  dependency_fingerprint: result.dependency_fingerprint,
                }
              : {}),
          });
        }
      }
    });
  }

  const encoded = (value: TaskWrite) =>
    spans.encode(TaskWrite)(Effect.succeed(value));
  function missingTarget(target: { profile: ProfileId; task: TaskId }) {
    return Effect.gen(function* () {
      const credential = yield* BearerCredential;
      const read = yield* storage(() =>
        authority.authorizeProfile({ credential, profile: target.profile }),
      );
      if (read.kind === "auth_refused")
        return yield* Effect.fail(accessError(read));
      if (read.kind === "profile_deleted")
        return yield* Effect.fail(missingProfile());
      const error = missingTask(
        target.task,
        read.kind === "read" ? read.profile : undefined,
      );
      return yield* encodeNotFound(error, { status: 404 }).pipe(Effect.orDie);
    });
  }

  return {
    create: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "create",
      ({ params, payload }) =>
        append(params.profile, (append) =>
          createTask(decodeTaskId(crypto.randomUUID()), payload, append),
        ).pipe(Effect.flatMap((result) => respond(result))),
    ),
    createSeries: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "createSeries",
      ({ params, payload }) =>
        append(
          params.profile,
          (append) =>
            createSeries(decodeTaskId(crypto.randomUUID()), payload, append),
          "tasks.createSeries",
        ).pipe(Effect.flatMap((result) => respond(result, undefined, true))),
    ),
    edit: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "edit",
      ({ params, payload }) =>
        append(params.profile, (append) =>
          editTask(params.task, payload, append),
        ).pipe(Effect.flatMap((result) => respond(result, params))),
    ),
    editSeries: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "editSeries",
      ({ params, payload }) =>
        append(
          params.profile,
          (append) => editSeries(params.task, payload, append),
          "tasks.editSeries",
        ).pipe(Effect.flatMap((result) => respond(result, params))),
    ),
    setRecurrence: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "setRecurrence",
      ({ params, payload }) =>
        append(
          params.profile,
          (append) => setRecurrence(params.task, payload, append),
          "tasks.setRecurrence",
        ).pipe(Effect.flatMap((result) => respond(result, params))),
    ),
    skipOccurrence: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "skipOccurrence",
      ({ params, payload }) =>
        append(
          params.profile,
          (append) => skipOccurrence(params.task, payload, append),
          "tasks.skipOccurrence",
        ).pipe(Effect.flatMap((result) => respond(result, params))),
    ),
    transition: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "transition",
      ({ params, payload }) =>
        append(params.profile, (append) =>
          transitionTask(params.task, payload, append),
        ).pipe(Effect.flatMap((result) => respond(result, params))),
    ),
    delete: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "delete",
      ({ params, query }) =>
        append(params.profile, (append) =>
          deleteTask(params.task, query, append),
        ).pipe(
          Effect.flatMap((result) =>
            result.kind === "Refused" && result.reason === "stale_generation"
              ? encodeInvalidTask(
                  new InvalidTask({ message: "stale_generation" }),
                  { status: 422 },
                ).pipe(Effect.orDie)
              : respond(result, params),
          ),
          Effect.catchTag("InvalidTask", () => Effect.fail(storageFailure())),
        ),
    ),
  };
}

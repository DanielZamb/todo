import {
  BearerCredential,
  DependencyRejected,
  exitStatus,
  InvalidTask,
  TaskConflict,
  TaskWrite,
  TodoApi,
} from "@todo/contract";
import type { ProfileId, TaskId } from "@todo/domain";
import type { Authority, Store } from "@todo/store";
import { Effect } from "effect";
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
} from "./tracing.ts";

const conflict = HttpServerResponse.schemaJson(TaskConflict);
const dependency = HttpServerResponse.schemaJson(DependencyRejected);
type Target = Parameters<Authority["appendTransfer"]>[0];
type Result = Awaited<
  | ReturnType<Authority["appendTransfer"]>
  | ReturnType<Authority["appendRevert"]>
>;

export function transferHandlers({
  authority,
  store,
  spans,
  wake,
}: {
  readonly authority: Authority;
  readonly store: Store;
  readonly spans: HttpSpans;
  readonly wake: () => void;
}) {
  const handle = (
    operation: "tasks.move" | "tasks.copy" | "tasks.revert",
    params: { profile: ProfileId; task: TaskId },
    run: (target: Target) => Promise<Result>,
  ) =>
    Effect.gen(function* () {
      noteTaskOperation(operation);
      const credential = yield* BearerCredential;
      const { marker } = yield* storage(() => store.readCut(() => undefined));
      const result = yield* Effect.tryPromise({
        try: () =>
          run({ ...params, credential, generation: marker.generation }),
        catch: storageFailure,
      });
      switch (result.kind) {
        case "auth_refused":
          return yield* Effect.fail(accessError(result));
        case "profile_deleted":
          return yield* Effect.fail(missingProfile());
        case "profile_absent":
          noteExpectedRefusal();
          return yield* Effect.fail(storageFailure());
        case "missing_task": {
          const access = yield* storage(() =>
            authority.authenticateProfile({
              profile: params.profile,
              credential,
            }),
          );
          if (access.kind === "auth_refused")
            return yield* Effect.fail(accessError(access));
          if (access.kind === "profile_deleted")
            return yield* Effect.fail(missingProfile());
          return yield* Effect.fail(
            missingTask(
              params.task,
              access.kind === "read" ? access.profile : undefined,
            ),
          );
        }
        case "conflict":
          return yield* conflict(
            { _tag: "Conflict", ...exitStatus(4), latest: result.latest },
            { status: 409 },
          ).pipe(Effect.orDie);
        case "invalid":
          return yield* Effect.fail(
            new InvalidTask({ message: result.message }),
          );
        case "external_collision":
          return yield* Effect.fail(
            new InvalidTask({
              message: result.message,
              details: result.details,
            }),
          );
        case "Refused":
          return yield* Effect.fail(
            new InvalidTask({ message: result.reason }),
          );
        case "dependency_refused":
          return yield* dependency(result.dependency_error, {
            status: 422,
          }).pipe(Effect.orDie);
        case "Failed":
          return yield* Effect.fail(storageFailure());
        case "committed":
          return yield* Effect.succeed({
            ...result.task,
            operation_position: result.position,
            ...("removed_dependencies" in result
              ? {
                  removed_dependencies: result.removed_dependencies,
                  affected_versions: result.affected_versions,
                }
              : {}),
          }).pipe(spans.encode(TaskWrite));
        // The projected result. Nothing was committed, so there is no position.
        case "preview":
          return yield* Effect.succeed({
            ...result.task,
            dry_run: true,
            ...("removed_dependencies" in result
              ? {
                  removed_dependencies: result.removed_dependencies,
                  affected_versions: result.affected_versions,
                }
              : {}),
            ...("managed_image_count" in result
              ? {
                  managed_image_count: result.managed_image_count,
                  managed_image_bytes: result.managed_image_bytes,
                }
              : {}),
          }).pipe(spans.encode(TaskWrite));
      }
    });
  return {
    move: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "move",
      ({ params, payload }) =>
        handle("tasks.move", params, (target) =>
          authority.appendTransfer(
            target,
            "move",
            payload,
            spans.observe,
            wake,
          ),
        ),
    ),
    copy: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "copy",
      ({ params, payload }) =>
        handle("tasks.copy", params, (target) =>
          authority.appendTransfer(
            target,
            "copy",
            payload,
            spans.observe,
            wake,
          ),
        ),
    ),
    revert: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "revert",
      ({ params, payload }) =>
        handle("tasks.revert", params, (target) =>
          authority.appendRevert(target, payload, spans.observe, wake),
        ),
    ),
  };
}

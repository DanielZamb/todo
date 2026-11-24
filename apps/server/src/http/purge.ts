import {
  BearerCredential,
  exitStatus,
  InvalidTask,
  PurgeReport,
  PurgeRequiresDelete,
  PurgeStoppedBySnapshot,
  TaskConflict,
  TodoApi,
} from "@todo/contract";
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
import { type HttpSpans, noteTaskOperation } from "./tracing.ts";

const conflict = HttpServerResponse.schemaJson(TaskConflict);
const requiresDelete = HttpServerResponse.schemaJson(PurgeRequiresDelete);
const stoppedBySnapshot = HttpServerResponse.schemaJson(PurgeStoppedBySnapshot);

export function purgeHandler({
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
  return HttpApiBuilder.handler(
    TodoApi,
    "tasks",
    "purge",
    ({ params, payload }) =>
      Effect.gen(function* () {
        noteTaskOperation("tasks.purge");
        const credential = yield* BearerCredential;
        const { marker } = yield* storage(() => store.readCut(() => undefined));
        const result = yield* Effect.tryPromise({
          try: () =>
            authority.appendPurge(
              { ...params, credential, generation: marker.generation },
              payload,
              spans.observe,
              wake,
            ),
          catch: storageFailure,
        });
        switch (result.kind) {
          case "auth_refused":
            return yield* Effect.fail(accessError(result));
          case "profile_absent":
          case "profile_deleted":
            return yield* Effect.fail(missingProfile());
          case "missing_task": {
            const profile = yield* storage(() =>
              authority.authenticateProfile({
                profile: params.profile,
                credential,
              }),
            );
            if (profile.kind === "auth_refused")
              return yield* Effect.fail(accessError(profile));
            if (profile.kind !== "read")
              return yield* Effect.fail(missingProfile());
            return yield* Effect.fail(
              missingTask(params.task, profile.profile),
            );
          }
          case "conflict":
            return yield* conflict(
              { _tag: "Conflict", ...exitStatus(4), latest: result.latest },
              { status: 409 },
            ).pipe(Effect.orDie);
          case "live_task":
            return yield* requiresDelete(
              {
                _tag: "InvalidTask",
                ...exitStatus(2),
                message: "validation",
                latest: result.latest,
              },
              { status: 422 },
            ).pipe(Effect.orDie);
          case "snapshot_refused":
            return yield* stoppedBySnapshot(
              {
                _tag: "InvalidTask",
                ...exitStatus(2),
                message: result.message,
                code: result.code,
                details:
                  result.snapshot_id === undefined
                    ? {}
                    : { snapshot_id: result.snapshot_id },
              },
              { status: 422 },
            ).pipe(Effect.orDie);
          case "Refused":
            return yield* Effect.fail(
              new InvalidTask({ message: result.reason }),
            );
          case "Failed":
            return yield* Effect.fail(storageFailure());
          case "preview":
            return yield* Effect.succeed({
              generated_at: result.generated_at,
              status: "would_purge",
              dry_run: true,
            } as const).pipe(spans.encode(PurgeReport));
          case "purged":
            return yield* Effect.succeed({
              generated_at: result.generated_at,
              status: "deleted",
              ...("position" in result
                ? { operation_position: result.position }
                : {}),
            } as const).pipe(spans.encode(PurgeReport));
        }
      }),
  );
}

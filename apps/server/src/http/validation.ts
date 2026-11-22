import {
  BadRequest,
  BearerCredential,
  ValidationHistory,
} from "@todo/contract";
import { ProfileId, TaskId, Version } from "@todo/domain";
import type { Authority, Store } from "@todo/store";
import { Effect, Schema } from "effect";
import { HttpRouter, HttpServerRequest } from "effect/http";
import { HttpApiMiddleware } from "effect/http-api";
import {
  accessError,
  missingProfile,
  storage,
  storageFailure,
} from "./errors.ts";
import {
  type AttachmentOperation,
  noteExpectedRefusal,
  noteTaskOperation,
} from "./tracing.ts";

type Attempt = Parameters<Authority["rejectTaskValidation"]>[1];
const attempts = new Map<string, Attempt["kind"]>([
  ["create", "TaskCreated"],
  ["createSeries", "TaskCreated"],
  ["edit", "TaskEdited"],
  ["editSeries", "TaskEdited"],
  ["setRecurrence", "TaskEdited"],
  ["skipOccurrence", "TaskCancelled"],
  ["transition", "TaskCompleted"],
  ["delete", "TaskDeleted"],
  ["move", "TaskMovedOut"],
  ["copy", "TaskCreated"],
  ["revert", "TaskReverted"],
  ["depend", "DependencyAdded"],
  ["undepend", "DependencyRemoved"],
  ["attach", "AttachmentAdded"],
  ["detach", "AttachmentRemoved"],
  ["labelAttachment", "TaskEdited"],
  ["uploadAttachment", "AttachmentAdded"],
]);
const attachmentOperations = new Map<string, AttachmentOperation>([
  ["attach", "tasks.attach"],
  ["detach", "tasks.detach"],
  ["labelAttachment", "tasks.labelAttachment"],
  ["uploadAttachment", "tasks.uploadAttachment"],
]);
const readFields = Schema.decodeUnknownSync(
  Schema.Struct({
    from_version: Schema.optionalKey(Schema.Unknown),
    action: Schema.optionalKey(Schema.Unknown),
  }),
);
const readAction = Schema.decodeUnknownOption(
  Schema.Literals(["complete", "cancel", "reopen"]),
);
const readVersion = Schema.decodeUnknownOption(Version);
const readProfile = Schema.decodeUnknownOption(ProfileId);
const readTask = Schema.decodeUnknownOption(TaskId);

export const invalidRequest = (kind: string) =>
  new BadRequest({
    message: `Invalid request ${kind.toLowerCase()}; check the endpoint schema and retry.`,
  });

function rejectedFields(input: unknown) {
  try {
    return readFields(input);
  } catch {
    return {};
  }
}

export const validationHistory = (authority: Authority, store: Store) =>
  HttpApiMiddleware.layerSchemaErrorTransform(
    ValidationHistory,
    (error, { endpoint }) =>
      Effect.gen(function* () {
        const schema = error.kind;
        const attachmentOperation = attachmentOperations.get(
          endpoint.identifier,
        );
        if (attachmentOperation) noteTaskOperation(attachmentOperation);
        if (endpoint.identifier === "depend") noteTaskOperation("tasks.depend");
        if (endpoint.identifier === "undepend")
          noteTaskOperation("tasks.undepend");
        if (endpoint.identifier === "createSeries")
          noteTaskOperation("tasks.createSeries");
        if (endpoint.identifier === "editSeries")
          noteTaskOperation("tasks.editSeries");
        if (endpoint.identifier === "setRecurrence")
          noteTaskOperation("tasks.setRecurrence");
        if (endpoint.identifier === "skipOccurrence")
          noteTaskOperation("tasks.skipOccurrence");
        const attempted = attempts.get(endpoint.identifier);
        if (attempted && (schema === "Payload" || schema === "Query")) {
          let kind = attempted;
          const params = yield* HttpRouter.params;
          const profile = readProfile(params.profile);
          const task = readTask(params.task);
          if (profile._tag === "Some") {
            const request = yield* HttpServerRequest.HttpServerRequest;
            const credential = yield* BearerCredential;
            const { marker } = yield* storage(() =>
              store.readCut(() => undefined),
            );
            const fields =
              schema === "Query"
                ? {
                    from_version: Number(
                      new URL(request.url, "http://127.0.0.1").searchParams.get(
                        "from_version",
                      ),
                    ),
                  }
                : rejectedFields(
                    yield* request.json.pipe(
                      Effect.orElseSucceed(() => undefined),
                    ),
                  );
            const version = readVersion(fields.from_version);
            if (kind === "TaskCompleted") {
              const action = readAction(
                "action" in fields ? fields.action : undefined,
              );
              if (action._tag === "Some") {
                if (action.value === "cancel") kind = "TaskCancelled";
                if (action.value === "reopen") kind = "TaskReopened";
              }
            }
            const result = yield* storage(() =>
              authority.rejectTaskValidation(
                {
                  credential,
                  profile: profile.value,
                  generation: marker.generation,
                },
                {
                  kind,
                  schema,
                  ...(task._tag === "Some" ? { task: task.value } : {}),
                  ...(version._tag === "Some"
                    ? { version: version.value }
                    : {}),
                },
              ),
            );
            if (result.kind === "auth_refused")
              return yield* Effect.fail(accessError(result));
            if (
              result.kind === "profile_absent" &&
              (kind === "DependencyAdded" ||
                kind === "DependencyRemoved" ||
                attachmentOperation)
            ) {
              noteExpectedRefusal();
              return yield* Effect.fail(storageFailure());
            }
            if (
              result.kind === "profile_absent" ||
              result.kind === "profile_deleted"
            )
              return yield* Effect.fail(missingProfile());
            if (result.kind === "stale_generation")
              return yield* Effect.fail(storageFailure());
          }
        }
        return yield* Effect.fail(invalidRequest(error.kind));
      }),
  );

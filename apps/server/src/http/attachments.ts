import {
  AttachManyReport,
  AttachmentImage,
  BearerCredential,
  exitStatus,
  InvalidTask,
  NotFound,
  TaskConflict,
  TaskWrite,
  TodoApi,
} from "@todo/contract";
import type { ProfileId, TaskId } from "@todo/domain";
import type { Authority, Store } from "@todo/store";
import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { attachmentBatchReport } from "./attachment-reports.ts";
import {
  accessError,
  missingProfile,
  missingTask,
  storage,
  storageFailure,
} from "./errors.ts";
import {
  type AttachmentOperation,
  type HttpSpans,
  noteExpectedRefusal,
  noteTaskOperation,
} from "./tracing.ts";

const encodeConflict = HttpServerResponse.schemaJson(TaskConflict);

function absentRefusal() {
  noteExpectedRefusal();
  return storageFailure();
}

function attachmentMissing() {
  return new NotFound({
    message:
      "Attachment not found; read the Task and use a current Attachment id.",
  });
}

export function attachmentHandlers({
  authority,
  store,
  spans,
  wake,
}: {
  readonly authority: Authority;
  readonly store: Store;
  readonly spans: HttpSpans;
  readonly wake?: () => void | Promise<void>;
}) {
  function single(
    operation: AttachmentOperation,
    params: { readonly profile: ProfileId; readonly task: TaskId },
    command: Parameters<Authority["appendAttachment"]>[1],
  ) {
    return Effect.gen(function* () {
      noteTaskOperation(operation);
      const credential = yield* BearerCredential;
      const result = yield* Effect.tryPromise({
        try: () =>
          authority.appendAttachment(
            {
              ...params,
              credential,
              generation: store.readCut(() => undefined).marker.generation,
            },
            command,
            spans.observe,
            wake,
          ),
        catch: storageFailure,
      });
      switch (result.kind) {
        case "auth_refused":
          return yield* Effect.fail(accessError(result));
        case "profile_deleted":
          return yield* Effect.fail(missingProfile());
        case "profile_absent":
          return yield* Effect.fail(
            command.kind === "upload"
              ? missingTask(params.task)
              : absentRefusal(),
          );
        case "missing_task":
          return yield* Effect.fail(missingTask(params.task, result.profile));
        case "missing_attachment":
          return yield* Effect.fail(attachmentMissing());
        case "conflict":
          return yield* encodeConflict(
            { _tag: "Conflict", ...exitStatus(4), latest: result.latest },
            { status: 409 },
          ).pipe(Effect.orDie);
        case "rejected":
          if (result.reason === "validation")
            return yield* Effect.fail(
              new InvalidTask({ message: "validation" }),
            );
          return yield* Effect.fail(storageFailure());
        case "Failed":
        case "Refused":
          return yield* Effect.fail(storageFailure());
        case "committed":
          return yield* spans.encode(TaskWrite)(
            Effect.succeed({
              ...result.task,
              operation_position: result.position,
            }),
          );
      }
    });
  }

  return {
    attach: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "attach",
      ({ params, payload }) =>
        single("tasks.attach", params, { kind: "attach", input: payload }),
    ),
    detach: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "detach",
      ({ params, payload }) =>
        single("tasks.detach", params, { kind: "detach", input: payload }).pipe(
          Effect.catchTag("InvalidTask", () => Effect.fail(storageFailure())),
        ),
    ),
    labelAttachment: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "labelAttachment",
      ({ params, payload }) =>
        single("tasks.labelAttachment", params, {
          kind: "label",
          input: payload,
        }).pipe(
          Effect.catchTag("InvalidTask", () => Effect.fail(storageFailure())),
        ),
    ),
    uploadAttachment: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "uploadAttachment",
      ({ params, payload }) =>
        single("tasks.uploadAttachment", params, {
          kind: "upload",
          input: payload,
        }),
    ),
    attachmentImage: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "attachmentImage",
      ({ params }) =>
        Effect.gen(function* () {
          noteTaskOperation("tasks.attachmentImage");
          const credential = yield* BearerCredential;
          const result = yield* storage(() =>
            authority.attachmentImage(
              { credential, profile: params.profile },
              params.task,
              params.attachment,
            ),
          );
          if (result.kind === "auth_refused")
            return yield* Effect.fail(accessError(result));
          if (result.kind === "profile_deleted")
            return yield* Effect.fail(missingProfile());
          if (result.kind === "profile_absent")
            return yield* Effect.fail(missingTask(params.task));
          if (result.value.kind === "missing_task")
            return yield* Effect.fail(missingTask(params.task, result.profile));
          if (result.value.kind === "missing_image")
            return yield* Effect.fail(
              new NotFound({ message: "Managed image not found" }),
            );
          return yield* spans.encode(AttachmentImage)(
            Effect.succeed(result.value.image),
          );
        }),
    ),
    attachMany: HttpApiBuilder.handler(
      TodoApi,
      "tasks",
      "attachMany",
      ({ params, payload }) =>
        Effect.gen(function* () {
          noteTaskOperation("tasks.attachMany");
          const credential = yield* BearerCredential;
          const result = yield* Effect.tryPromise({
            try: () =>
              authority.appendAttachmentBatch(
                { credential, profile: params.profile },
                payload,
                spans.observe,
                wake,
              ),
            catch: storageFailure,
          });
          if (result.kind === "auth_refused")
            return yield* Effect.fail(accessError(result));
          if (result.kind === "profile_deleted")
            return yield* Effect.fail(missingProfile());
          if (result.kind === "profile_absent")
            return yield* Effect.fail(absentRefusal());
          if (result.kind !== "batch")
            return yield* Effect.fail(storageFailure());
          return yield* spans.encode(AttachManyReport)(
            Effect.succeed(attachmentBatchReport(result)),
          );
        }),
    ),
  };
}

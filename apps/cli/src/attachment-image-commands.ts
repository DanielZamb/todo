import { readFileSync, writeFileSync } from "node:fs";
import { HttpRefusal, type ProfileScope } from "@todo/client-core";
import {
  InvalidTask,
  InvalidTaskInput,
  NotFound,
  Task,
  Version,
} from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import {
  AttachmentIdSchema,
  attachmentImageFailureMessage,
  decodeImageBytes,
  prepareUploadInput,
  renderAttachmentImage,
  UploadAttachmentResponse15,
  uploadAttachmentResponse,
} from "./attachment-image-shape.ts";
import { type CommandHost, cliRoot, remoteName } from "./command-context.ts";
import { asCliFailure, CliFailure, invalidArgs, printJson } from "./output.ts";
import { withGuide } from "./reference.ts";
import { dueDay, receiptView, renderTask } from "./task-output.ts";
import { ownFiles, scopedTask, writeReceiptCut } from "./task-scope.ts";

/** Injectable filesystem interface for `upload-attachment` and `attachment-image`. */
export type AttachmentImageIo = {
  readonly readBytes: (path: string) => Uint8Array;
  readonly writeBytes: (path: string, bytes: Uint8Array) => void;
};

const defaultIo: AttachmentImageIo = {
  readBytes: (path) => readFileSync(path),
  writeBytes: (path, bytes) => writeFileSync(path, bytes),
};

function decodeArg<A>(schema: Schema.Decoder<A, never>, value: unknown): A {
  try {
    return Schema.decodeUnknownSync(schema)(value);
  } catch (error) {
    throw invalidArgs(String(error));
  }
}

function validateExpected(expected: Option.Option<number>) {
  if (
    Option.isSome(expected) &&
    (!Number.isSafeInteger(expected.value) || expected.value < 1)
  )
    throw invalidArgs("--expected-version must be a positive integer");
}

function attachmentImageFailure(error: unknown): never {
  if (error instanceof HttpRefusal && error.status === 404) {
    const missing = Schema.decodeUnknownOption(NotFound)(error.body);
    if (Option.isSome(missing) && !missing.value.details) {
      if (missing.value.message.startsWith("Managed image not found"))
        throw new CliFailure(
          3,
          "not_found",
          "Managed image not found; read todo show <id>",
        );
      if (missing.value.message.startsWith("Attachment not found"))
        throw new CliFailure(
          3,
          "not_found",
          "Attachment not found; read todo show <id>",
        );
    }
  }
  if (error instanceof HttpRefusal && error.status === 422) {
    const invalid = Schema.decodeUnknownOption(InvalidTask)(error.body);
    if (Option.isSome(invalid)) {
      throw invalidArgs(
        invalid.value.message === "validation"
          ? attachmentImageFailureMessage
          : invalid.value.message,
      );
    }
    const badInput = Schema.decodeUnknownOption(InvalidTaskInput)(error.body);
    if (Option.isSome(badInput)) throw invalidArgs(badInput.value.message);
  }
  throw error;
}

async function resolveVersion(
  host: CommandHost,
  scope: ProfileScope,
  task: Task["id"],
  expected: Option.Option<number>,
) {
  validateExpected(expected);
  if (Option.isSome(expected)) return Version.make(expected.value);
  const before = await scope.request(
    (api, profile) => api.tasks.show({ params: { profile, task } }),
    host.trace.request(),
  );
  return before.version;
}

/** `upload-attachment` (`tasks.uploadAttachment`) and `attachment-image` (`tasks.attachmentImage`) commands. */
export function attachmentImageCommands(
  host: CommandHost,
  io: AttachmentImageIo = defaultIo,
) {
  const uploadAttachment = Command.make(
    "upload-attachment",
    {
      id: Argument.String("task-id"),
      file: Argument.String("file"),
      mime: Flag.String("mime").pipe(Flag.optional),
      name: Flag.String("name").pipe(Flag.optional),
      label: Flag.String("label").pipe(Flag.optional),
      expected: Flag.Int("expected-version").pipe(Flag.optional),
    },
    (input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const result = yield* Effect.tryPromise({
          try: async () => {
            const taskId = decodeArg(Task.fields.id, input.id);
            validateExpected(input.expected);
            let bytes: Uint8Array;
            try {
              bytes = io.readBytes(input.file);
            } catch (error) {
              throw invalidArgs(`Cannot read image file: ${String(error)}`);
            }
            const prepared = prepareUploadInput({
              filePath: input.file,
              bytes,
              ...(Option.isSome(input.mime) && { mime: input.mime.value }),
              ...(Option.isSome(input.name) && { name: input.name.value }),
              ...(Option.isSome(input.label) && { label: input.label.value }),
            });
            return scopedTask(host, cfg, async ({ scope }) => {
              const from_version = await resolveVersion(
                host,
                scope,
                taskId,
                input.expected,
              );
              const task = await scope
                .request(
                  (api, profile) =>
                    api.tasks.uploadAttachment({
                      params: { profile, task: taskId },
                      payload: { ...prepared, from_version },
                    }),
                  host.trace.request(),
                )
                .catch(attachmentImageFailure);
              return {
                task,
                cut:
                  cfg.format === "json"
                    ? undefined
                    : await writeReceiptCut(host, scope),
              };
            });
          },
          catch: asCliFailure,
        });
        yield* host.write(
          cfg.format === "json"
            ? printJson(
                UploadAttachmentResponse15,
                uploadAttachmentResponse(result.task, remoteName(cfg)),
              )
            : renderTask(
                receiptView(result.task, result.cut, ownFiles(cfg)),
                cfg.format,
                dueDay(result.task.due_at),
              ),
        );
      }),
  ).pipe(withGuide("upload-attachment"));

  const attachmentImage = Command.make(
    "attachment-image",
    {
      id: Argument.String("task-id"),
      attachment: Argument.String("attachment-id"),
      output: Flag.String("output").pipe(Flag.optional),
    },
    (input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const result = yield* Effect.tryPromise({
          try: async () => {
            const taskId = decodeArg(Task.fields.id, input.id);
            const attachmentId = decodeArg(
              AttachmentIdSchema,
              input.attachment,
            );
            const outputPath = Option.getOrUndefined(input.output);
            if (outputPath !== undefined && outputPath.length === 0)
              throw invalidArgs("--output must not be empty.");
            const image = await scopedTask(host, cfg, ({ scope }) =>
              scope
                .request(
                  (api, profile) =>
                    api.tasks.attachmentImage({
                      params: {
                        profile,
                        task: taskId,
                        attachment: attachmentId,
                      },
                    }),
                  host.trace.request(),
                )
                .catch(attachmentImageFailure),
            );
            const bytes = decodeImageBytes(image.data);
            if (outputPath !== undefined) {
              try {
                io.writeBytes(outputPath, bytes);
              } catch (error) {
                throw invalidArgs(`Cannot write image file: ${String(error)}`);
              }
            }
            return { image, bytes, outputPath };
          },
          catch: asCliFailure,
        });
        yield* host.write(
          renderAttachmentImage(
            result.image,
            result.bytes.length,
            cfg.format,
            result.outputPath,
          ),
        );
      }),
  ).pipe(withGuide("attachment-image"));

  return [uploadAttachment, attachmentImage] as const;
}

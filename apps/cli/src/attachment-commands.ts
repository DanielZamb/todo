import { readFileSync } from "node:fs";
import { HttpRefusal, type ProfileScope } from "@todo/client-core";
import {
  type AttachManyRow,
  AttachTask,
  DetachTask,
  InvalidTask,
  LabelAttachment,
  NotFound,
  type ProfileSummary,
  Task,
  Version,
} from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import {
  AttachmentCommandResponse15,
  attachmentCommandResponse,
  attachmentLocation,
  parseAttachManyText,
  renderAttachMany,
} from "./attachment-shape.ts";
import { type CommandHost, cliRoot, remoteName } from "./command-context.ts";
import {
  asCliFailure,
  CliFailure,
  invalidArgs,
  PrintedFailure,
  printJson,
} from "./output.ts";
import { withGuide } from "./reference.ts";
import { dueDay, receiptView, renderTask } from "./task-output.ts";
import {
  ownFiles,
  scopedTask,
  type TaskSettings,
  taskNotFound,
  writeReceiptCut,
} from "./task-scope.ts";

const defaultRead = (file: string) =>
  readFileSync(file === "-" ? 0 : file, "utf8");

type RowProfile = Pick<typeof ProfileSummary.Type, "id" | "name">;

function decodeArg<A>(schema: Schema.Decoder<A, never>, value: unknown): A {
  try {
    return Schema.decodeUnknownSync(schema)(value);
  } catch (error) {
    throw invalidArgs(String(error));
  }
}

function validateExpected(expected: number) {
  if (!Number.isSafeInteger(expected) || expected < 0)
    throw invalidArgs("--expected-version must be a positive integer");
}

function attachmentFailure(error: unknown): never {
  if (error instanceof HttpRefusal && error.status === 404) {
    const missing = Schema.decodeUnknownOption(NotFound)(error.body);
    // Server returns a 404 NotFound with `details: undefined` for a missing Attachment, whereas
    // `taskFailure` treats any 404 without `details` as a missing Profile. Catch Attachment 404 here first.
    if (
      Option.isSome(missing) &&
      !missing.value.details &&
      missing.value.message.startsWith("Attachment not found")
    )
      throw new CliFailure(
        3,
        "not_found",
        "Attachment not found; read todo show <id>",
      );
  }
  if (error instanceof HttpRefusal && error.status === 422) {
    const invalid = Schema.decodeUnknownOption(InvalidTask)(error.body);
    if (Option.isSome(invalid)) throw invalidArgs(invalid.value.message);
  }
  throw error;
}

async function resolveVersion(
  host: CommandHost,
  scope: ProfileScope,
  task: Task["id"],
  expected: number,
) {
  validateExpected(expected);
  if (expected > 0) return Version.make(expected);
  const before = await scope.request(
    (api, profile) => api.tasks.show({ params: { profile, task } }),
    host.trace.request(),
  );
  return before.version;
}

function rewriteAttachNotFound(
  cfg: TaskSettings,
  profile: RowProfile,
  row: typeof AttachManyRow.Type,
): typeof AttachManyRow.Type {
  if (
    row.outcome !== "rejected" ||
    !row.error ||
    row.error.code !== "not_found"
  )
    return row;
  const targetId = row.task_id ?? row.error.details?.task_id;
  if (!targetId) return row;
  const cli = taskNotFound(
    cfg,
    row.error.details?.profile ?? profile,
    targetId,
  );
  const details = cli.details as {
    readonly profile: RowProfile;
    readonly task_id: string;
    readonly recovery: string;
  };
  return {
    ...row,
    error: {
      ...row.error,
      message: cli.message,
      details: {
        current_version: row.error.details?.current_version ?? null,
        ...row.error.details,
        ...details,
      },
    },
  };
}

/** `attach`, `detach`, `label-attachment`, and `attach-many` commands (`C04`). */
export function attachmentCommands(
  host: CommandHost,
  readText: (file: string) => string = defaultRead,
) {
  const attach = Command.make(
    "attach",
    {
      id: Argument.String("task-id"),
      value: Argument.String("path-or-url"),
      label: Flag.String("label").pipe(Flag.optional),
      expected: Flag.Int("expected-version").pipe(Flag.withDefault(0)),
    },
    (input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const result = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, async ({ scope }) => {
              const taskId = decodeArg(Task.fields.id, input.id);
              const location = attachmentLocation(input.value, remoteName(cfg));
              const label = Option.isSome(input.label)
                ? decodeArg(AttachTask.fields.label.schema, input.label.value)
                : undefined;
              const from_version = await resolveVersion(
                host,
                scope,
                taskId,
                input.expected,
              );
              const task = await scope
                .request(
                  (api, profile) =>
                    api.tasks.attach({
                      params: { profile, task: taskId },
                      payload: {
                        from_version,
                        location,
                        ...(label !== undefined && { label }),
                      },
                    }),
                  host.trace.request(),
                )
                .catch(attachmentFailure);
              return {
                task,
                cut:
                  cfg.format === "json"
                    ? undefined
                    : await writeReceiptCut(host, scope),
              };
            }),
          catch: asCliFailure,
        });
        yield* host.write(
          cfg.format === "json"
            ? printJson(
                AttachmentCommandResponse15,
                attachmentCommandResponse(result.task, false, remoteName(cfg)),
              )
            : renderTask(
                receiptView(result.task, result.cut, ownFiles(cfg)),
                cfg.format,
                dueDay(result.task.due_at),
              ),
        );
      }),
  ).pipe(withGuide("attach"));

  // Ledger (`cli.argv.detach-label`): `detach` must not declare `--label`.
  const detach = Command.make(
    "detach",
    {
      id: Argument.String("task-id"),
      value: Argument.String("attachment-id"),
      expected: Flag.Int("expected-version").pipe(Flag.withDefault(0)),
      dryRun: booleanFlag("dry-run"),
    },
    (input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const result = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, async ({ scope }) => {
              validateExpected(input.expected);
              const taskId = decodeArg(Task.fields.id, input.id);
              const attachment_id = decodeArg(
                DetachTask.fields.attachment_id,
                input.value,
              );
              if (input.dryRun) {
                const before = await scope.request(
                  (api, profile) =>
                    api.tasks.show({ params: { profile, task: taskId } }),
                  host.trace.request(),
                );
                const from_version =
                  input.expected > 0
                    ? Version.make(input.expected)
                    : before.version;
                if (from_version !== before.version)
                  throw new CliFailure(
                    4,
                    "occ_conflict",
                    `Task changed; current Version is ${before.version}`,
                  );
                if (
                  !(before.attachments ?? []).some(
                    (item) => item.id === attachment_id,
                  )
                )
                  throw new CliFailure(
                    3,
                    "not_found",
                    "Attachment not found; read todo show <id>",
                  );
                return {
                  task: {
                    ...before,
                    attachments: (before.attachments ?? []).filter(
                      (item) => item.id !== attachment_id,
                    ),
                  },
                  cut:
                    cfg.format === "json"
                      ? undefined
                      : await writeReceiptCut(host, scope),
                };
              }
              const from_version = await resolveVersion(
                host,
                scope,
                taskId,
                input.expected,
              );
              const task = await scope
                .request(
                  (api, profile) =>
                    api.tasks.detach({
                      params: { profile, task: taskId },
                      payload: { from_version, attachment_id },
                    }),
                  host.trace.request(),
                )
                .catch(attachmentFailure);
              return {
                task,
                cut:
                  cfg.format === "json"
                    ? undefined
                    : await writeReceiptCut(host, scope),
              };
            }),
          catch: asCliFailure,
        });
        yield* host.write(
          cfg.format === "json"
            ? printJson(
                AttachmentCommandResponse15,
                attachmentCommandResponse(
                  result.task,
                  input.dryRun,
                  remoteName(cfg),
                ),
              )
            : `${input.dryRun ? "Dry run\n\n" : ""}${renderTask(
                receiptView(result.task, result.cut, ownFiles(cfg)),
                cfg.format,
                dueDay(result.task.due_at),
              )}`,
        );
      }),
  ).pipe(withGuide("detach"));

  const labelAttachment = Command.make(
    "label-attachment",
    {
      id: Argument.String("task-id"),
      attachment: Argument.String("attachment-id"),
      label: Flag.String("label").pipe(Flag.optional),
      expected: Flag.Int("expected-version").pipe(Flag.withDefault(0)),
    },
    (input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const task = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, async ({ scope }) => {
              const taskId = decodeArg(Task.fields.id, input.id);
              const attachment_id = decodeArg(
                LabelAttachment.fields.attachment_id,
                input.attachment,
              );
              const label = decodeArg(
                LabelAttachment.fields.label,
                Option.getOrNull(input.label),
              );
              const from_version = await resolveVersion(
                host,
                scope,
                taskId,
                input.expected,
              );
              return scope
                .request(
                  (api, profile) =>
                    api.tasks.labelAttachment({
                      params: { profile, task: taskId },
                      payload: { from_version, attachment_id, label },
                    }),
                  host.trace.request(),
                )
                .catch(attachmentFailure);
            }),
          catch: asCliFailure,
        });
        yield* host.write(
          cfg.format === "json"
            ? printJson(
                AttachmentCommandResponse15,
                attachmentCommandResponse(task, false, remoteName(cfg)),
              )
            : "Attachment label updated",
        );
      }),
  ).pipe(withGuide("label-attachment"));

  const attachMany = Command.make(
    "attach-many",
    {
      file: Argument.String("file"),
      dryRun: booleanFlag("dry-run"),
    },
    (input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const report = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, async ({ scope, profile }) => {
              let raw: string;
              try {
                raw = readText(input.file);
              } catch (error) {
                throw invalidArgs(
                  `Cannot read Attachment batch: ${String(error)}`,
                );
              }
              const body = parseAttachManyText(raw);
              const reply = await scope.request(
                (api, targetProfile) =>
                  api.tasks.attachMany({
                    params: { profile: targetProfile },
                    payload: {
                      ...body,
                      dry_run: input.dryRun || (body.dry_run ?? false),
                    },
                  }),
                host.trace.request(),
              );
              return {
                ...reply,
                items: reply.items.map((row) =>
                  rewriteAttachNotFound(cfg, profile, row),
                ),
              };
            }),
          catch: asCliFailure,
        });
        const failed = report.totals.rejected > 0;
        yield* host.write(
          renderAttachMany(report, cfg.format),
          process.stdout,
          !failed,
        );
        if (failed) {
          const exit = report.items.some(
            (row) => row.error?.code === "occ_conflict",
          )
            ? 4
            : 2;
          return yield* Effect.fail(
            new PrintedFailure(
              exit,
              "attach_many_failed",
              "Attach many failed.",
            ),
          );
        }
      }),
  ).pipe(withGuide("attach-many"));

  return [attach, detach, labelAttachment, attachMany] as const;
}

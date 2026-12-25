import { BunServices } from "@effect/platform-bun";
import {
  ClientFailure,
  HttpRefusal,
  type ProfileScope,
  serverRequired,
} from "@todo/client-core";
import {
  CreateSeries,
  CreateTask,
  DeleteTask,
  EditSeries,
  type EditTask,
  InvalidTask,
  InvalidTaskInput,
  NotFound,
  type QuickAddDraft,
  QuickAddInput,
  type SetRecurrence,
  Task,
  Version,
} from "@todo/contract";
import { Effect, Option, Schema, Struct } from "effect";
import { Argument, Command, Flag, Prompt } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import { type CommandHost, cliRoot, remoteName } from "./command-context.ts";
import {
  resolveAppendedDescription,
  validateAppendDesc,
} from "./edit-description.ts";
import { asCliFailure, generatedAt, invalidArgs } from "./output.ts";
import { withGuide } from "./reference.ts";
import {
  attachments,
  badInput,
  optionalString,
  recurrenceFlag,
  repeatedString,
  taskChanges,
  taskOptions,
} from "./task-input.ts";
import {
  dueDay,
  receiptView,
  renderRemove,
  renderTask,
  taskView,
} from "./task-output.ts";
import { purgeVersion, renderPurge } from "./task-purge.ts";
import {
  bootstrap,
  ownFiles,
  scopedTask,
  taskCut,
  withCurrent,
  writeReceiptCut,
} from "./task-scope.ts";

const targetOptions = {
  id: Argument.String("task-id"),
  expected: Flag.Int("expected-version").pipe(Flag.withDefault(0)),
};

const missingVersion =
  "--expected-version is required and must be > 0; read the Task's current Version";

const skipValidationMessage =
  "Task cannot be skipped; skip requires an open or snoozed Occurrence of an active recurring Series.";

function skipFailure(error: unknown): never {
  if (error instanceof HttpRefusal && error.status === 422) {
    const invalid = Schema.decodeUnknownOption(InvalidTask)(error.body);
    if (Option.isSome(invalid))
      throw invalidArgs(
        invalid.value.message === "validation"
          ? skipValidationMessage
          : invalid.value.message,
      );
  }
  throw error;
}

type TaskChange =
  | {
      name: "edit";
      changes: EditTask["changes"];
      recurrence: SetRecurrence["recurrence"] | undefined;
      appendDesc?: string;
    }
  | { name: "done" | "cancel" | "reopen" | "skip" };

const decodeCreateRule = Schema.decodeUnknownSync(
  CreateSeries.fields.recurrence,
);
const decodeEditRule = Schema.decodeUnknownSync(EditSeries.fields.recurrence);

const currentTask = (
  host: CommandHost,
  scope: ProfileScope,
  task: Task["id"],
) =>
  scope
    .request(
      (api, profile) => api.tasks.show({ params: { profile, task } }),
      host.trace.request(),
    )
    .catch((error: unknown) => {
      // A missing Task is the answer; a 404 that names no Profile is a missing Profile, which ends the command.
      if (
        error instanceof HttpRefusal &&
        Schema.is(NotFound)(error.body) &&
        error.body.details !== undefined
      )
        return undefined;
      throw error;
    });

async function expectedVersion(
  host: CommandHost,
  scope: ProfileScope,
  task: Task["id"],
  expected: number,
) {
  if (Number.isSafeInteger(expected) && expected > 0)
    return Version.make(expected);
  const current = await currentTask(host, scope, task);
  if (!current) throw invalidArgs(missingVersion);
  throw withCurrent(
    2,
    "invalid_args",
    `--expected-version is required; pass --expected-version ${current.version}`,
    current,
    await taskCut(host, scope),
  );
}

async function editChanges(
  host: CommandHost,
  scope: ProfileScope,
  task: Task["id"],
  fromVersion: Version,
  changes: EditTask["changes"],
  appendDesc?: string,
) {
  if (changes.project_name !== undefined && appendDesc === undefined)
    return changes;
  const current = await currentTask(host, scope, task).catch(
    (error: unknown) => {
      // This read only fetches the Project the edit keeps (and existing description for --append-desc); the edit itself is the user's operation. A
      // credential that is refused here, for the Task or for the whole Profile, still sends the edit,
      // and the server's answer to the edit is the one printed: the CLI never ends a write on a
      // refusal of its own preparatory read.
      if (
        error instanceof HttpRefusal &&
        (error.status === 401 || error.status === 403)
      )
        return undefined;
      throw error;
    },
  );
  const project =
    changes.project_name === undefined && current
      ? { project_id: current.project_id }
      : {};
  const description =
    appendDesc !== undefined
      ? {
          description: current
            ? resolveAppendedDescription(
                current.description,
                appendDesc,
                current.version === fromVersion,
              )
            : appendDesc,
        }
      : {};
  return { ...changes, ...project, ...description };
}

async function quickDraft(
  host: CommandHost,
  scope: ProfileScope,
  payload: QuickAddInput,
) {
  try {
    return await scope.request(
      (api, profile) => api.reads.quickAdd({ params: { profile }, payload }),
      host.trace.request(),
    );
  } catch (error) {
    if (
      error instanceof HttpRefusal &&
      error.status === 422 &&
      Schema.is(InvalidTaskInput)(error.body)
    )
      throw invalidArgs(error.body.message);
    // The transport treats POST as a write, but this request only reads.
    if (
      error instanceof ClientFailure &&
      error.code === "write_outcome_unknown"
    )
      throw serverRequired();
    throw error;
  }
}

export function taskWrites(host: CommandHost) {
  const add = Command.make(
    "add",
    {
      ...taskOptions,
      dependsOn: repeatedString("depends-on"),
      attach: repeatedString("attach"),
      link: repeatedString("link"),
      label: optionalString("label"),
      titleWords: Argument.String("title").pipe(Argument.variadic()),
      parse: optionalString("parse"),
    },
    (input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        if (input.titleWords.length > 0 === Option.isSome(input.parse))
          return yield* Effect.fail(
            invalidArgs("Use a literal title or --parse <text>"),
          );
        const prepare = (draft?: QuickAddDraft) => {
          try {
            const changes = taskChanges(
              input,
              draft?.title ?? input.titleWords.join(" "),
            );
            const depends_on = Schema.decodeUnknownOption(
              CreateTask.fields.depends_on.schema,
            )(input.dependsOn);
            if (Option.isNone(depends_on))
              throw invalidArgs(
                "--depends-on requires distinct nonempty Task ids, at most 13 and at most 200 characters each. Choose visible Tasks in this Profile and retry.",
              );
            const attached = attachments(
              input.attach,
              input.link,
              input.label,
              remoteName(cfg),
            );
            const recurrence = recurrenceFlag(
              input.recurrence,
              decodeCreateRule,
            );
            const task = Schema.decodeUnknownSync(CreateTask)({
              ...(draft && {
                due_at: draft.due_at,
                scheduled_at: draft.scheduled_at,
                priority: draft.priority,
                ...(draft.project !== null && { project_name: draft.project }),
              }),
              ...changes,
              ...(draft && {
                tag_names: [...draft.tags, ...(changes.tag_names ?? [])],
              }),
              attachments: attached,
              ...(depends_on.value.length > 0 && {
                depends_on: depends_on.value,
              }),
            });
            return { task, recurrence };
          } catch (error) {
            throw badInput(error);
          }
        };
        const source = yield* Effect.try({
          try: () => {
            if (Option.isNone(input.parse))
              return { kind: "literal", payload: prepare() } as const;
            const parsed = Schema.decodeUnknownOption(QuickAddInput)({
              text: input.parse.value,
              now: generatedAt(),
              time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            });
            if (Option.isNone(parsed))
              throw invalidArgs("Quick-add text must not be empty");
            return { kind: "parse", payload: parsed.value } as const;
          },
          catch: badInput,
        });
        const text = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, async ({ scope }) => {
              const { task, recurrence } =
                source.kind === "parse"
                  ? prepare(await quickDraft(host, scope, source.payload))
                  : source.payload;
              const result = await scope.request(
                (api, profile) =>
                  recurrence
                    ? api.tasks.createSeries({
                        params: { profile },
                        payload: { task, recurrence },
                      })
                    : api.tasks.create({ params: { profile }, payload: task }),
                host.trace.request(),
              );
              return renderTask(
                taskView(
                  result,
                  await writeReceiptCut(host, scope),
                  ownFiles(cfg),
                ),
                cfg.format,
                dueDay(result.due_at),
                result,
              );
            }),
          catch: asCliFailure,
        });
        yield* host.write(text);
      }),
  ).pipe(withGuide("add"));

  const change = (command: TaskChange, id: string, version: number) =>
    Effect.gen(function* () {
      const cfg = yield* cliRoot;
      const task = Task.fields.id.make(id);
      const text = yield* Effect.tryPromise({
        try: () =>
          scopedTask(host, cfg, async ({ scope }) => {
            const from_version = await expectedVersion(
              host,
              scope,
              task,
              version,
            );
            const fields =
              command.name === "edit"
                ? await editChanges(
                    host,
                    scope,
                    task,
                    from_version,
                    command.changes,
                    command.appendDesc,
                  )
                : {};
            const result = await scope
              .request((api, profile) => {
                const params = { profile, task };
                if (command.name === "skip")
                  return api.tasks.skipOccurrence({
                    params,
                    payload: { from_version },
                  });
                if (command.name !== "edit")
                  return api.tasks.transition({
                    params,
                    payload: {
                      from_version,
                      action:
                        command.name === "done" ? "complete" : command.name,
                    },
                  });
                const payload = { from_version, changes: fields };
                return command.recurrence === undefined
                  ? api.tasks.edit({ params, payload })
                  : api.tasks.setRecurrence({
                      params,
                      payload: { ...payload, recurrence: command.recurrence },
                    });
              }, host.trace.request())
              .catch((error: unknown) =>
                command.name === "skip"
                  ? skipFailure(error)
                  : Promise.reject(error),
              );
            return renderTask(
              receiptView(result, await writeReceiptCut(host, scope)),
              cfg.format,
              dueDay(result.due_at),
              result,
            );
          }),
        catch: asCliFailure,
      });
      yield* host.write(text);
    });

  const edit = Command.make(
    "edit",
    {
      ...taskOptions,
      ...targetOptions,
      title: optionalString("title"),
      appendDesc: optionalString("append-desc"),
    },
    (input) =>
      Effect.try({
        try: () => {
          const appendDesc = validateAppendDesc(input.desc, input.appendDesc);
          const changes = taskChanges(
            input,
            Option.getOrUndefined(input.title),
          );
          const recurrence = recurrenceFlag(input.recurrence, decodeEditRule);
          return {
            name: "edit",
            changes,
            recurrence,
            ...(appendDesc !== undefined ? { appendDesc } : {}),
          } as const;
        },
        catch: badInput,
      }).pipe(
        Effect.flatMap((command) => change(command, input.id, input.expected)),
      ),
  ).pipe(withGuide("edit"));

  const transition = (name: "done" | "cancel" | "reopen") =>
    Command.make(name, targetOptions, ({ id, expected }) =>
      change({ name }, id, expected),
    ).pipe(withGuide(name));

  const skip = Command.make("skip", targetOptions, ({ id, expected }) =>
    id.length === 0
      ? Effect.fail(invalidArgs("Task id must not be empty."))
      : change({ name: "skip" }, id, expected),
  ).pipe(withGuide("skip"));

  return [
    add,
    edit,
    transition("done"),
    transition("cancel"),
    transition("reopen"),
    skip,
    remove(host),
  ] as const;
}

const DeleteOptions = Schema.Struct(
  Struct.omit(DeleteTask.fields, ["from_version"]),
);
const removeUsage =
  "rm requires a nonempty task-id, --expected-version <positive integer> and, when supplied, --dependency-fingerprint <64 lowercase hex characters>. Preview with --dry-run, then retry with the current Version and confirmation.";

function remove(host: CommandHost) {
  return Command.make(
    "rm",
    {
      ...targetOptions,
      force: booleanFlag("force"),
      withDependencies: booleanFlag("with-dependencies"),
      dryRun: booleanFlag("dry-run"),
      fingerprint: optionalString("dependency-fingerprint"),
    },
    (input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const fingerprint = Option.getOrUndefined(input.fingerprint);
        const options = Schema.decodeUnknownOption(DeleteOptions)({
          with_dependencies: input.withDependencies,
          dry_run: input.dryRun,
          ...(fingerprint !== undefined && {
            dependency_fingerprint: fingerprint,
          }),
        });
        if (!input.id || Option.isNone(options))
          return yield* Effect.fail(invalidArgs(removeUsage));
        const task = Task.fields.id.make(input.id);
        if (input.force) {
          const text = yield* Effect.tryPromise({
            try: () =>
              scopedTask(
                host,
                cfg,
                async ({ scope }) => {
                  const from_version = Version.make(
                    await purgeVersion(host, scope, task, input.expected),
                  );
                  const report = await scope.request(
                    (api, profile) =>
                      api.tasks.purge({
                        params: { profile, task },
                        payload: {
                          from_version,
                          ...(input.dryRun && { dry_run: true as const }),
                        },
                      }),
                    host.trace.request(),
                  );
                  return renderPurge(report, cfg.format);
                },
                "sparse",
              ),
            catch: asCliFailure,
          });
          return yield* host.write(text);
        }
        const text = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, async ({ scope }) => {
              const from_version = await expectedVersion(
                host,
                scope,
                task,
                input.expected,
              );
              const request = (query: typeof DeleteTask.Type) =>
                scope.request(
                  (api, profile) =>
                    api.tasks.delete({ params: { profile, task }, query }),
                  host.trace.request(),
                );
              let query = { from_version, ...options.value };
              if (
                !input.dryRun &&
                !input.withDependencies &&
                cfg.format === "md" &&
                process.stdin.isTTY &&
                process.stdout.isTTY
              ) {
                const preview = await request({ from_version, dry_run: true });
                const edges = preview.removed_dependencies ?? [];
                if (edges.length) {
                  const { tasks } = await bootstrap(host, scope);
                  const title = (id: string) =>
                    tasks.find((task) => task.id === id)?.title ?? id;
                  const confirmed = await Effect.runPromise(
                    Effect.gen(function* () {
                      yield* host.write(
                        edges
                          .map(
                            ({ dependent_id, blocker_id }) =>
                              `${title(dependent_id)} depends on ${title(blocker_id)} (${dependent_id} <- ${blocker_id})\n`,
                          )
                          .join(""),
                        process.stdout,
                        false,
                      );
                      return yield* Prompt.run(
                        Prompt.Confirm({
                          message: "Delete Task and remove these Dependencies?",
                          initial: false,
                          placeholder: { defaultDeny: "[y/N]" },
                        }),
                      ).pipe(Effect.catch(() => Effect.succeed(false)));
                    }).pipe(Effect.provide(BunServices.layer)),
                  );
                  if (!confirmed) return "Cancelled\n";
                  query = { ...query, with_dependencies: true };
                }
                const dependency_fingerprint = preview.dependency_fingerprint;
                if (dependency_fingerprint)
                  query = { ...query, dependency_fingerprint };
              }
              return renderRemove(await request(query), cfg.format);
            }),
          catch: asCliFailure,
        });
        yield* host.write(text);
      }),
  ).pipe(withGuide("rm"));
}

import { HttpRefusal, revertTarget } from "@todo/client-core";
import { NotFound, Task, TaskConflict, Version } from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { type CommandHost, cliRoot } from "./command-context.ts";
import { asCliFailure, CliFailure, invalidArgs } from "./output.ts";
import { withGuide } from "./reference.ts";
import { dueDay, receiptView, renderTask } from "./task-output.ts";
import {
  scopedTask,
  taskCut,
  withCurrent,
  writeReceiptCut,
} from "./task-scope.ts";

const usage =
  "revert requires seq and --expected-version to be positive integers. Read todo history <task-id>, then retry with its operation seq and the Task's current Version.";
const unknownOperation =
  "Operation not found for a Task in this Profile. Read todo history <task-id>.";
const refused =
  "Revert refused. Read the current Task and its History before retrying.";

/**
 * Candidate 15 prints the Task a Revert returns as its store holds it, which
 * has no attachments list; the receipt and the conflict's latest never show one.
 */
export const withoutAttachments = <
  T extends { readonly attachments?: unknown },
>(
  task: T,
) => {
  const { attachments: _, ...plain } = task;
  return plain;
};

const positive = (value: number) => Number.isSafeInteger(value) && value > 0;

/** Candidate 15's Revert refusals, which are not the other writes': the Task is named only by the operation. */
export async function revertFailure(
  error: unknown,
  rebuild: () => Promise<ReturnType<typeof withCurrent>>,
) {
  if (!(error instanceof HttpRefusal)) return undefined;
  if (Option.isSome(Schema.decodeUnknownOption(NotFound)(error.body)))
    return new CliFailure(3, "not_found", "Task not found. Read todo list.");
  if (Option.isSome(Schema.decodeUnknownOption(TaskConflict)(error.body)))
    return rebuild();
  const reason = (error.body as { readonly message?: unknown } | null)?.message;
  if (error.status === 422 && typeof reason === "string")
    return new CliFailure(2, reason, refused);
  return undefined;
}

export function taskRevert(host: CommandHost) {
  return Command.make(
    "revert",
    {
      seq: Argument.Int("seq"),
      expected: Flag.Int("expected-version").pipe(Flag.withDefault(0)),
    },
    ({ seq, expected }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        if (!positive(seq) || !positive(expected))
          return yield* Effect.fail(invalidArgs(usage));
        const text = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, async ({ scope, profile }) => {
              const cut = await taskCut(host, scope);
              const operation = await scope.operation(seq, {
                ...host.trace.request(),
                generation: cut.through.generation,
              });
              const target = operation && revertTarget(operation, profile.id);
              if (!target)
                throw new CliFailure(3, "not_found", unknownOperation);
              let latest: Task | undefined;
              try {
                const result = await scope.request(
                  (api, scoped) =>
                    api.tasks.revert({
                      params: {
                        profile: scoped,
                        task: Task.fields.id.make(target),
                      },
                      payload: {
                        from_version: Version.make(expected),
                        seq: operation.seq,
                      },
                    }),
                  host.trace.request(),
                );
                return renderTask(
                  receiptView(
                    withoutAttachments(result),
                    await writeReceiptCut(host, scope),
                  ),
                  cfg.format,
                  dueDay(result.due_at),
                  result,
                );
              } catch (error) {
                if (error instanceof HttpRefusal)
                  latest = Option.getOrUndefined(
                    Schema.decodeUnknownOption(TaskConflict)(error.body),
                  )?.latest;
                const failure = await revertFailure(error, async () =>
                  withCurrent(
                    4,
                    "occ_conflict",
                    refused,
                    latest && withoutAttachments(latest),
                    cut,
                  ),
                );
                if (failure) throw failure;
                throw error;
              }
            }),
          catch: asCliFailure,
        });
        yield* host.write(text);
      }),
  ).pipe(withGuide("revert"));
}

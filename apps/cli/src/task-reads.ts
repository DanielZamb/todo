import { Task } from "@todo/contract";
import { Effect } from "effect";
import { Argument, Command } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import { type CommandHost, cliRoot } from "./command-context.ts";
import { resolveFieldOptions, TASK_FIELDS } from "./field-selection.ts";
import { listInput, listOptions } from "./list-input.ts";
import { asCliFailure } from "./output.ts";
import { withGuide } from "./reference.ts";
import { optionalString } from "./task-input.ts";
import { readTaskList } from "./task-list-read.ts";
import {
  dueDay,
  renderHistory,
  renderList,
  renderTask,
  taskOutputRows,
  taskView,
} from "./task-output.ts";
import { ownFiles, scopedTask, taskCut } from "./task-scope.ts";
import { requireShowInput, resolvePrefixInCut } from "./task-show-prefix.ts";

export function taskReads(host: CommandHost) {
  const show = Command.make(
    "show",
    {
      id: Argument.String("task-id"),
      fields: optionalString("fields"),
      compact: booleanFlag("compact"),
    },
    ({ id, fields, compact }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const input = yield* Effect.try({
          try: () => requireShowInput(id),
          catch: asCliFailure,
        });
        const selection = yield* Effect.try({
          try: () => resolveFieldOptions(fields, compact, TASK_FIELDS),
          catch: asCliFailure,
        });
        const text = yield* Effect.tryPromise({
          try: () =>
            scopedTask(
              host,
              cfg,
              async ({ scope, profile: selectedProfile }) => {
                let prefetchedCut:
                  | Awaited<ReturnType<typeof taskCut>>
                  | undefined;
                let task: typeof Task.fields.id.Type;
                if (input.kind === "direct") {
                  task = input.id;
                } else {
                  prefetchedCut = await taskCut(host, scope);
                  task = resolvePrefixInCut(
                    prefetchedCut,
                    selectedProfile,
                    input,
                  );
                }
                const result = await scope.request(
                  (api, profile) =>
                    api.tasks.show({ params: { profile, task } }),
                  host.trace.request(),
                );
                const cut = prefetchedCut ?? (await taskCut(host, scope));
                return renderTask(
                  taskView(result, cut, ownFiles(cfg)),
                  cfg.format,
                  dueDay(result.due_at),
                  undefined,
                  selection,
                );
              },
            ),
          catch: asCliFailure,
        });
        yield* host.write(text);
      }),
  ).pipe(withGuide("show"));

  const history = Command.make(
    "history",
    { id: Argument.String("task-id") },
    ({ id }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const task = Task.fields.id.make(id);
        const entries = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, ({ scope }) =>
              scope.request(
                (api, profile) =>
                  api.reads.history({ params: { profile, task } }),
                host.trace.request(),
              ),
            ),
          catch: asCliFailure,
        });
        yield* host.write(renderHistory(entries, cfg.format));
      }),
  ).pipe(withGuide("history"));

  const listFlags = {
    ...listOptions,
    fields: optionalString("fields"),
    compact: booleanFlag("compact"),
  };
  const list = Command.make("list", listFlags, (input) =>
    Effect.gen(function* () {
      const { fields, compact, ...filters } = input;
      const cfg = yield* cliRoot;
      const selection = yield* Effect.try({
        try: () => resolveFieldOptions(fields, compact, TASK_FIELDS),
        catch: asCliFailure,
      });
      const { query, reported } = yield* Effect.try({
        try: () => listInput(filters),
        catch: asCliFailure,
      });
      const { cut, tasks } = yield* Effect.tryPromise({
        try: () => readTaskList(host, cfg, query),
        catch: asCliFailure,
      });
      yield* host.write(
        renderList(taskOutputRows(tasks, cut), cfg.format, reported, selection),
      );
    }),
  ).pipe(withGuide("list"));

  return [list, show, history] as const;
}

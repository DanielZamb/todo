import { Task } from "@todo/contract";
import { Effect } from "effect";
import { Argument, Command } from "effect/cli";
import { type CommandHost, cliRoot } from "./command-context.ts";
import { listInput, listOptions } from "./list-input.ts";
import { asCliFailure } from "./output.ts";
import { withGuide } from "./reference.ts";
import { readTaskList } from "./task-list-read.ts";
import {
  dueDay,
  renderHistory,
  renderList,
  renderTask,
  taskOutputRows,
  taskView,
} from "./task-output.ts";
import { scopedTask, taskCut } from "./task-scope.ts";

export function taskReads(host: CommandHost) {
  const show = Command.make(
    "show",
    { id: Argument.String("task-id") },
    ({ id }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const task = Task.fields.id.make(id);
        const text = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, async ({ scope }) => {
              const result = await scope.request(
                (api, profile) => api.tasks.show({ params: { profile, task } }),
                host.trace.request(),
              );
              return renderTask(
                taskView(result, await taskCut(host, scope), "inspect"),
                cfg.format,
                dueDay(result.due_at),
              );
            }),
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

  const list = Command.make("list", listOptions, (input) =>
    Effect.gen(function* () {
      const cfg = yield* cliRoot;
      const { query, reported } = yield* Effect.try({
        try: () => listInput(input),
        catch: asCliFailure,
      });
      const { cut, tasks } = yield* Effect.tryPromise({
        try: () => readTaskList(host, cfg, query),
        catch: asCliFailure,
      });
      yield* host.write(
        renderList(taskOutputRows(tasks, cut), cfg.format, reported),
      );
    }),
  ).pipe(withGuide("list"));

  return [list, show, history] as const;
}

import type { ProfileSync } from "@todo/client-core";
import { Task } from "@todo/contract";
import { Effect } from "effect";
import { Argument, Command } from "effect/cli";
import { type CommandHost, cliRoot } from "./command-context.ts";
import { listInput, listOptions } from "./list-input.ts";
import { asCliFailure, CliFailure } from "./output.ts";
import { withGuide } from "./reference.ts";
import {
  dueDay,
  renderHistory,
  renderList,
  renderTask,
  taskView,
} from "./task-output.ts";
import { scopedTask, taskCatalog } from "./task-scope.ts";

function waitForCut(sync: ProfileSync) {
  return new Promise<NonNullable<ReturnType<ProfileSync["getSnapshot"]>>>(
    (resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(
          new CliFailure(
            1,
            "server_required",
            "Timed out waiting for the Todo Profile.",
          ),
        );
      }, 5000);
      const unsubscribe = sync.subscribe(publish);
      function cleanup() {
        clearTimeout(timeout);
        unsubscribe();
      }
      function publish() {
        const cut = sync.getSnapshot();
        if (cut) {
          cleanup();
          resolve(cut);
        }
      }
      void sync.done.then(
        () => {
          cleanup();
          reject(
            new CliFailure(1, "server_required", "The Todo Profile closed."),
          );
        },
        (error) => {
          cleanup();
          reject(error);
        },
      );
      publish();
    },
  );
}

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
                taskView(
                  result,
                  await taskCatalog(host, scope, [result]),
                  true,
                ),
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
      const text = yield* Effect.tryPromise({
        try: () =>
          scopedTask(host, cfg, async ({ scope, client, credential }) => {
            const sync = client.syncProfile(
              { profile: scope.profile, credential },
              host.trace.request(),
            );
            try {
              const cut = await waitForCut(sync);
              const result = await sync.queryTasks(query, host.trace.request());
              if (sync.getSnapshot() !== cut)
                throw new CliFailure(
                  1,
                  "stale_scope",
                  "The Todo Profile cut changed.",
                );
              if (result.kind === "too_broad")
                throw new CliFailure(
                  2,
                  result.error.code,
                  result.error.message,
                );
              if (result.kind !== "list")
                throw new CliFailure(
                  1,
                  "invalid_response",
                  "The Todo Profile did not return a Task list.",
                );
              return renderList(
                result.tasks.map((task) => {
                  const day = dueDay(task.due_at);
                  return {
                    view: taskView(task, cut.catalog),
                    ...(day !== undefined && { day }),
                  };
                }),
                cfg.format,
                reported,
              );
            } finally {
              sync.stop();
              await sync.done;
            }
          }),
        catch: asCliFailure,
      });
      yield* host.write(text);
    }),
  ).pipe(withGuide("list"));

  return [list, show, history] as const;
}

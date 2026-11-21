import type { ProfileSync } from "@todo/client-core";
import { Task, TaskFilters, type TaskRead } from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { Argument, Command } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import { type CommandHost, cliRoot } from "./command-context.ts";
import { asCliFailure, CliFailure, invalidArgs } from "./output.ts";
import { withGuide } from "./reference.ts";
import { optionalString } from "./task-input.ts";
import {
  dueDay,
  renderHistory,
  renderList,
  renderTask,
  taskView,
} from "./task-output.ts";
import { scopedTask, taskCatalog } from "./task-scope.ts";

const listOptions = {
  ready: booleanFlag("ready"),
  blocked: booleanFlag("blocked"),
  order: optionalString("order"),
  status: optionalString("status"),
  project: optionalString("project"),
  tag: optionalString("tag"),
  priority: optionalString("priority"),
  today: booleanFlag("today"),
  overdue: booleanFlag("overdue"),
  inbox: booleanFlag("inbox"),
  due: optionalString("due"),
  scheduled: optionalString("scheduled"),
  attachment: optionalString("attachment"),
  text: optionalString("text"),
  prefix: optionalString("prefix"),
  energy: optionalString("energy"),
  estimate: optionalString("estimate"),
};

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

  const list = Command.make(
    "list",
    listOptions,
    ({ today, overdue, inbox, ...input }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const raw = Object.fromEntries(
          Object.entries(input).flatMap<[string, string | boolean]>(
            ([key, value]) => {
              if (typeof value === "boolean")
                return value ? [[key, value]] : [];
              return Option.isSome(value) &&
                (value.value !== "" || key === "text" || key === "prefix")
                ? [[key, value.value]]
                : [];
            },
          ),
        );
        const filters = yield* Effect.try({
          try: () => Schema.decodeUnknownSync(TaskFilters)(raw),
          catch: (error) =>
            invalidArgs(
              typeof raw.text === "string" && raw.text.length > 200
                ? "--text must be at most 200 UTF-16 code units"
                : raw.prefix !== undefined &&
                    !Schema.is(TaskFilters.fields.prefix.schema)(raw.prefix)
                  ? "--prefix must contain 1 to 36 hex digits or hyphens"
                  : `Invalid Task filters: ${String(error)}`,
            ),
        });
        const flags = { today, overdue, inbox };
        const reported = Object.fromEntries(
          Object.entries({ ...filters, ...flags }).flatMap(([key, value]) =>
            value === false ? [] : [[key, String(value)]],
          ),
        );
        const text = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, async ({ scope, client, credential }) => {
              const matches = await scope.request(
                (api, profile) =>
                  api.tasks.list({ params: { profile }, query: filters }),
                host.trace.request(),
              );
              let rows: readonly TaskRead[] = matches;
              let catalog = await taskCatalog(host, scope, matches);
              if (
                today ||
                overdue ||
                inbox ||
                (matches.length > 1 && filters.order === undefined)
              ) {
                const sync = client.syncProfile(
                  { profile: scope.profile, credential },
                  host.trace.request(),
                );
                try {
                  const cut = await waitForCut(sync);
                  const query = await sync.queryTasks(
                    {
                      view: { kind: "list", flags },
                      order: filters.order ?? "planning",
                    },
                    host.trace.request(),
                  );
                  if (query.kind !== "list")
                    throw new CliFailure(
                      1,
                      "invalid_response",
                      "The Todo Profile did not return a Task list.",
                    );
                  const byId = new Map(matches.map((row) => [row.id, row]));
                  rows = query.tasks.flatMap(({ id }) => {
                    const match = byId.get(id);
                    return match ? [match] : [];
                  });
                  catalog = cut.catalog;
                } finally {
                  sync.stop();
                  await sync.done;
                }
              }
              return renderList(
                rows.map((task) => {
                  const day = dueDay(task.due_at);
                  return {
                    view: taskView(task, catalog),
                    ...(day !== undefined && { day }),
                  };
                }),
                cfg.format,
                reported,
              );
            }),
          catch: asCliFailure,
        });
        yield* host.write(text);
      }),
  ).pipe(withGuide("list"));

  return [list, show, history] as const;
}

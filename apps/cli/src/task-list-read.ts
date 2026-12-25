import type { ProfileSync, TaskQuery } from "@todo/client-core";
import type { CommandHost } from "./command-context.ts";
import { CliFailure } from "./output.ts";
import {
  bootstrapSilenceMs,
  scopedTask,
  type TaskSettings,
  type taskScope,
} from "./task-scope.ts";

function waitForCut(sync: ProfileSync) {
  return new Promise<NonNullable<ReturnType<ProfileSync["getSnapshot"]>>>(
    (resolve, reject) => {
      const unsubscribe = sync.subscribe(publish);
      function publish() {
        const cut = sync.getSnapshot();
        if (cut) {
          unsubscribe();
          resolve(cut);
        }
      }
      void sync.done.then(
        () => {
          unsubscribe();
          reject(
            new CliFailure(1, "server_required", "The Todo Profile closed."),
          );
        },
        (error) => {
          unsubscribe();
          reject(error);
        },
      );
      publish();
    },
  );
}

type Bound = Awaited<ReturnType<typeof taskScope>>;

/** Runs a Task query inside a scope the caller already holds. */
export async function queryTasksIn(
  host: CommandHost,
  { scope, client, credential, profile }: Bound,
  query: TaskQuery,
) {
  const sync = client.syncProfile(
    { profile: scope.profile, credential },
    { ...host.trace.request(), openingSilenceMs: bootstrapSilenceMs },
  );
  try {
    const cut = await waitForCut(sync);
    const result = await sync.queryTasks(query, host.trace.request());
    if (sync.getSnapshot() !== cut)
      throw new CliFailure(1, "stale_scope", "The Todo Profile cut changed.");
    if (result.kind === "too_broad")
      throw new CliFailure(2, result.error.code, result.error.message);
    if (result.kind !== "list")
      throw new CliFailure(
        1,
        "invalid_response",
        "The Todo Profile did not return a Task list.",
      );
    return { profile, cut, tasks: result.tasks };
  } finally {
    sync.stop();
    await sync.done.catch(() => {});
  }
}

export function readTaskList(
  host: CommandHost,
  cfg: TaskSettings,
  query: TaskQuery = { view: { kind: "list" }, order: "planning" },
) {
  return scopedTask(host, cfg, (bound) => queryTasksIn(host, bound, query));
}

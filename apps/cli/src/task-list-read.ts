import type { ProfileSync, TaskQuery } from "@todo/client-core";
import type { CommandHost } from "./command-context.ts";
import { CliFailure } from "./output.ts";
import { scopedTask, type TaskSettings, type taskScope } from "./task-scope.ts";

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

type Bound = Awaited<ReturnType<typeof taskScope>>;

/** Runs a Task query inside a scope the caller already holds. */
export async function queryTasksIn(
  host: CommandHost,
  { scope, client, credential, profile }: Bound,
  query: TaskQuery,
) {
  const sync = client.syncProfile(
    { profile: scope.profile, credential },
    host.trace.request(),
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
    await sync.done;
  }
}

export function readTaskList(
  host: CommandHost,
  cfg: TaskSettings,
  query: TaskQuery = { view: { kind: "list" }, order: "planning" },
) {
  return scopedTask(host, cfg, (bound) => queryTasksIn(host, bound, query));
}

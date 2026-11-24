import type { BatchEditRequest, ImportRequest } from "@todo/contract";
import type { TaskCall } from "./commands.ts";

export function batchEditTasks(payload: BatchEditRequest): TaskCall {
  return (api, profile) =>
    api.tasks.batchEdit({ params: { profile }, payload });
}

export function importTasks(payload: ImportRequest): TaskCall {
  return (api, profile) =>
    api.tasks.importTasks({ params: { profile }, payload });
}

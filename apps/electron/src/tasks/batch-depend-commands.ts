import type { BatchEdgeRequest } from "@todo/contract";
import type { TaskCall } from "./commands.ts";

export function batchDependTasks(payload: BatchEdgeRequest): TaskCall {
  return (api, profile) =>
    api.tasks.batchDepend({ params: { profile }, payload });
}

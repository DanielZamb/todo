import { expect, it, vi } from "@effect/vitest";
import type { BatchEdgeRequest, Task } from "@todo/contract";
import { batchDependTasks } from "./batch-depend-commands.ts";

const profile = "work" as Task["profile_id"];

it("batchDependTasks forwards profile and payload to api.tasks.batchDepend", () => {
  const sentinel = { tag: "batch-depend-effect" } as never;
  const batchDepend = vi.fn(() => sentinel);
  const api = { tasks: { batchDepend } } as never;
  const payload = {
    items: [
      {
        action: "depend",
        dependent_id: "t-1" as Task["id"],
        blocker_id: "t-2" as Task["id"],
        from_version: 2 as Task["version"],
      },
    ],
    dry_run: false,
  } satisfies BatchEdgeRequest;

  const effect = batchDependTasks(payload)(api, profile);
  expect(effect).toBe(sentinel);
  expect(batchDepend).toHaveBeenCalledWith({ params: { profile }, payload });
});

import { expect, it, vi } from "@effect/vitest";
import type { BatchEditRequest, ImportRequest, Task } from "@todo/contract";
import { batchEditTasks, importTasks } from "./bulk-commands.ts";

const profile = "work" as Task["profile_id"];

it("batchEditTasks forwards profile and payload to api.tasks.batchEdit", () => {
  const sentinel = { tag: "batch-edit-effect" } as never;
  const batchEdit = vi.fn(() => sentinel);
  const api = { tasks: { batchEdit } } as never;
  const payload = {
    items: [
      { task_id: "t-1" as Task["id"], from_version: 2 as Task["version"] },
    ],
    changes: { priority: "P1" },
    dry_run: true,
  } satisfies BatchEditRequest;

  const effect = batchEditTasks(payload)(api, profile);
  expect(effect).toBe(sentinel);
  expect(batchEdit).toHaveBeenCalledWith({ params: { profile }, payload });
});

it("importTasks forwards profile and payload to api.tasks.importTasks", () => {
  const sentinel = { tag: "import-effect" } as never;
  const importFn = vi.fn(() => sentinel);
  const api = { tasks: { importTasks: importFn } } as never;
  const payload = {
    items: [{ external_id: "ext-1", title: "Imported" }],
    dry_run: false,
    close_missing: false,
  } satisfies ImportRequest;

  const effect = importTasks(payload)(api, profile);
  expect(effect).toBe(sentinel);
  expect(importFn).toHaveBeenCalledWith({ params: { profile }, payload });
});

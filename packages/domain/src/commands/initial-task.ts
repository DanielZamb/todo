import { Schema } from "effect";
import { type ProfileId, type TaskId, Version } from "../entities/ids.ts";
import type { Task, TaskDetails } from "../entities/task.ts";
import type { Instant } from "../entities/time.ts";

const firstVersion = Schema.decodeUnknownSync(Version)(1);

export function initialTask(
  profile: ProfileId,
  occurredAt: Instant,
  details: Partial<TaskDetails> &
    Pick<TaskDetails, "title"> &
    Pick<Task, "external_id" | "attachments"> & { readonly id: TaskId },
): Task {
  return {
    description: null,
    priority: "P3",
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "manual",
    project_id: null,
    tags: [],
    ...details,
    profile_id: profile,
    version: firstVersion,
    status: "open",
    occurrence: null,
    created_at: occurredAt,
    updated_at: occurredAt,
    completed_at: null,
    deleted_at: null,
  };
}

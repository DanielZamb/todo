import { type Instant, type Task, Version } from "@todo/domain";
import { Schema } from "effect";

const version = Schema.decodeUnknownSync(Version);

export function advanceTask(task: Task, occurredAt: Instant): Task {
  return {
    ...task,
    version: version(task.version + 1),
    updated_at: occurredAt,
  };
}

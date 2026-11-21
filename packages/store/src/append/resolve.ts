import { type Instant, type ProfileId, type Task, Version } from "@todo/domain";
import { Schema } from "effect";
import { readTask } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import {
  decodeCreate,
  decodeEdit,
  decodeEditTarget,
  type TaskEditCommand,
} from "./command.ts";
import { type TaskEvent, taskCreated, taskEdited } from "./facts.ts";

const version = Schema.decodeUnknownSync(Version);
const firstVersion = version(1);

export type TaskDecision =
  | {
      readonly kind: "accepted";
      readonly before: Task | null;
      readonly task: Task;
      readonly event: TaskEvent;
    }
  | {
      readonly kind: "refused";
      readonly reason: "conflict" | "profile_mismatch" | "validation";
    };

export function resolveTask(
  reader: ReadLease,
  profile: ProfileId,
  occurredAt: Instant,
  command: TaskEditCommand,
): TaskDecision {
  switch (command.kind) {
    case "CreateTask": {
      const parsed = decodeCreate(command);
      if (parsed._tag === "None")
        return { kind: "refused", reason: "validation" };
      const { kind: _kind, ...details } = parsed.value;
      const task: Task = {
        description: null,
        priority: "P3",
        scheduled_at: null,
        due_at: null,
        energy: null,
        estimate_min: null,
        source: "manual",
        ...details,
        project_id: null,
        tags: [],
        profile_id: profile,
        version: firstVersion,
        status: "open",
        occurrence: null,
        created_at: occurredAt,
        updated_at: occurredAt,
        completed_at: null,
        deleted_at: null,
      };
      return { kind: "accepted", before: null, task, event: taskCreated(task) };
    }
    case "EditTask": {
      const target = decodeEditTarget(command);
      if (target._tag === "None")
        return { kind: "refused", reason: "validation" };
      const before = readTask(reader, profile, target.value.id);
      if (!before || before.deleted_at !== null)
        return { kind: "refused", reason: "profile_mismatch" };
      if (before.version !== target.value.expectedVersion)
        return { kind: "refused", reason: "conflict" };

      const parsed = decodeEdit(command);
      if (parsed._tag === "None")
        return { kind: "refused", reason: "validation" };
      const task = {
        ...before,
        ...parsed.value.changes,
        version: version(before.version + 1),
        updated_at: occurredAt,
      };
      return {
        kind: "accepted",
        before,
        task,
        event: taskEdited(before, task),
      };
    }
    default: {
      void (command satisfies never);
      throw new Error("Unsupported Task command");
    }
  }
}

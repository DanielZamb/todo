import {
  type CreateTaskCommand,
  type EditTaskCommand,
  type Instant,
  type ProfileId,
  type Task,
  Version,
} from "@todo/domain";
import { Schema } from "effect";
import { readVisibleTask } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import {
  decodeCreate,
  decodeEdit,
  decodeEditTarget,
  hasDeferredFields,
} from "./command.ts";
import { type TaskEvent, taskCreated, taskEdited } from "./facts.ts";
import { advanceTask } from "./task-version.ts";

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
      readonly reason:
        | "conflict"
        | "profile_mismatch"
        | "validation"
        | "invalid_args";
    };

export function resolveTask(
  reader: ReadLease,
  profile: ProfileId,
  occurredAt: Instant,
  command: CreateTaskCommand | EditTaskCommand,
): TaskDecision {
  switch (command.kind) {
    case "CreateTask": {
      if (hasDeferredFields(command))
        return { kind: "refused", reason: "invalid_args" };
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
      const before = readVisibleTask(reader, profile, target.value.id);
      if (!before) return { kind: "refused", reason: "profile_mismatch" };
      if (before.version !== target.value.expectedVersion)
        return { kind: "refused", reason: "conflict" };
      if (hasDeferredFields(command))
        return { kind: "refused", reason: "invalid_args" };

      const parsed = decodeEdit(command);
      if (parsed._tag === "None")
        return { kind: "refused", reason: "validation" };
      const task = {
        ...advanceTask(before, occurredAt),
        ...parsed.value.changes,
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

import {
  type Attachment,
  type Instant,
  type ProfileId,
  type Task,
  type TaskId,
  Version,
} from "@todo/domain";
import { Schema } from "effect";
import type { Actor } from "../authority/actor.ts";
import { updateTask } from "../projection/tasks.ts";
import type { WriteLease } from "../sqlite/transactions.ts";
import {
  attachmentChanged,
  type TaskAttemptRejected,
  type TaskEvent,
  taskEdited,
} from "./facts.ts";
import { record } from "./log.ts";
import { boundedReceived } from "./rejection.ts";
import { taskDefinitions } from "./resolve-metadata.ts";

type AttachmentFactKind = Extract<
  TaskEvent["kind"],
  "AttachmentAdded" | "AttachmentRemoved" | "TaskEdited"
>;
type Acting = { readonly actor: Actor; readonly profile: ProfileId };
type Attempt = {
  readonly kind: AttachmentFactKind;
  readonly occurred_at: Instant;
  readonly task_id: TaskId | null;
  readonly from_version: Version | null;
};

export function rejectAttachment(
  writer: WriteLease,
  actor: Acting,
  attempt: Attempt,
  reason:
    | "conflict"
    | "validation"
    | "profile_mismatch"
    | "attachment_not_found"
    | "not_found"
    | "stale_generation",
  received: object | null,
) {
  const fact: TaskAttemptRejected = {
    entity_version: 1,
    occurred_at: attempt.occurred_at,
    kind: "TaskAttemptRejected",
    attempted_kind: attempt.kind,
    task_id: attempt.task_id,
    violations: [
      {
        field: "event",
        received: boundedReceived(received),
        code: reason,
      },
    ],
  };
  return record(writer, actor.actor, {
    outcome: "rejected",
    refusal: {
      profile: actor.profile,
      reason,
      event: fact,
      fromVersion: attempt.from_version,
    },
  });
}

const nextVersion = Schema.decodeUnknownSync(Version);

export function changedAttachments(
  before: Task,
  occurredAt: Instant,
  attachments: readonly Attachment[],
): Task {
  return {
    ...before,
    updated_at: occurredAt,
    version: nextVersion(before.version + 1),
    attachments,
  };
}

export function commitAttachments(
  writer: WriteLease,
  actor: Acting,
  kind: AttachmentFactKind,
  before: Task,
  after: Task,
) {
  const event = (() => {
    if (kind !== "TaskEdited") return attachmentChanged(kind, before, after);
    const definitions = taskDefinitions(writer, before);
    if (!definitions) throw new Error("Missing Attachment Task definitions");
    return taskEdited(before, after, definitions, definitions);
  })();
  const seq = record(writer, actor.actor, {
    outcome: "committed",
    profile: actor.profile,
    event,
    fromVersion: before.version,
    toVersion: after.version,
  });
  updateTask(writer, before, after);
  return seq;
}

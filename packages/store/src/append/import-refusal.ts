import {
  type ImportWitness,
  type Instant,
  inputLimits,
  type ProfileId,
  type TaskId,
  type Version,
} from "@todo/domain";
import type { TaskAttemptRejected } from "@todo/domain/history";
import type { Actor } from "../authority/actor.ts";
import type { WriteLease } from "../sqlite/transactions.ts";
import { storedWitness } from "./facts.ts";
import { record } from "./log.ts";
import { boundedReceived } from "./rejection.ts";

type ErrorDetails = {
  readonly current_version: Version | null;
  readonly dependency_error?: ImportWitness;
};
export type ImportError = {
  readonly exit: 2 | 4;
  readonly code: string;
  readonly message: string;
  readonly details?: ErrorDetails;
};

export class ImportRefusal extends Error {
  constructor(
    readonly reason: string,
    readonly error: ImportError,
  ) {
    super(reason);
  }
}

export function rejectImport(
  writer: WriteLease,
  access: { readonly profile: ProfileId; readonly actor: Actor },
  refusal: ImportRefusal,
  event: {
    readonly kind: "TaskEdited" | "TaskCreated" | "TaskCancelled";
    readonly occurred_at: Instant;
    readonly task_id?: TaskId;
    readonly input?: unknown;
    readonly actor?: string;
    readonly profile?: ProfileId;
    readonly from_version?: Version;
    readonly action?: "cancel";
    readonly next_task_id?: string;
    readonly next_occurrence_id?: string;
  },
  fromVersion: Version | null,
) {
  const { task_id: id, ...rest } = event;
  const task_id = id && id.length <= inputLimits.id ? id : null;
  const received = boundedReceived({
    ...rest,
    ...(task_id === null ? {} : { task_id }),
  });
  const witness = refusal.error.details?.dependency_error;
  const fact: TaskAttemptRejected = {
    entity_version: 1,
    kind: "TaskAttemptRejected",
    occurred_at: event.occurred_at,
    attempted_kind: event.kind,
    task_id,
    ...(witness === undefined
      ? {}
      : { details: storedWitness(witness, received) }),
    violations: [{ field: "event", received, code: refusal.reason }],
  };
  record(writer, access.actor, {
    outcome: "rejected",
    refusal: {
      profile: access.profile,
      fromVersion,
      reason: refusal.reason,
      event: fact,
    },
  });
}

export function itemRefusal(
  reason: string,
  current_version: Version | null,
  options: {
    readonly message?: string;
    readonly witness?: ImportWitness;
    readonly adoption?: boolean;
  } = {},
) {
  const message =
    options.witness?.message ??
    options.message ??
    (() => {
      switch (reason) {
        case "conflict":
          return options.adoption
            ? "Task changed and has no external id yet. Read its current Version and import again with task_id and from_version."
            : "Task changed since preview. Preview again and apply the current Version.";
        case "title_required":
          return "New Tasks need a title. Add a title and import again.";
        case "invalid_attachment":
          return "Invalid Attachment URI or file path. Fix this item and import again.";
        case "task_deleted":
          return "This Task is deleted. Restore it before importing changes.";
        case "external_id_conflict":
          return "This external id already belongs to a Task. Restore the deleted Task or use another external id.";
        default:
          return "Task fields are invalid. Check import-item and import again.";
      }
    })();
  return new ImportRefusal(reason, {
    exit: reason === "conflict" ? 4 : 2,
    code:
      options.witness?.code ??
      (reason === "conflict" ? "occ_conflict" : reason),
    message,
    details: {
      ...(options.witness && { dependency_error: options.witness }),
      current_version,
    },
  });
}

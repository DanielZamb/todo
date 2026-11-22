import {
  inputLimits,
  type ProfileId,
  type TaskId,
  type Version,
} from "@todo/domain";
import { type AuthorityOptions, instant } from "../authority/model.ts";
import { authorizationSpans } from "../authority/resolve.ts";
import { authorizeTaskWriter } from "../authority/task-write.ts";
import { generationOf } from "../sqlite/generation.ts";
import { type Store, withWriter } from "../sqlite/store.ts";
import type { TaskAttemptRejected } from "./facts.ts";
import { record } from "./log.ts";

export type ValidationAttempt = {
  readonly schema: "Payload" | "Query";
  readonly kind:
    | "TaskCreated"
    | "TaskEdited"
    | "TaskCompleted"
    | "TaskCancelled"
    | "TaskReopened"
    | "TaskDeleted"
    | "AttachmentAdded"
    | "AttachmentRemoved"
    | "DependencyAdded"
    | "DependencyRemoved";
  readonly task?: TaskId;
  readonly version?: Version;
};

export function rejectTaskValidation(
  store: Store,
  access: {
    readonly credential: string;
    readonly profile: ProfileId;
    readonly generation: number;
  },
  attempt: ValidationAttempt,
  options: AuthorityOptions,
) {
  const spans = authorizationSpans(options.observe);
  try {
    return withWriter(store, (writer) => {
      const time = (options.now ?? Date.now)();
      const authority = authorizeTaskWriter(
        writer,
        access.credential,
        access.profile,
        time,
        spans.collect,
      );
      if (authority.kind !== "allowed") return authority;
      if (generationOf(writer) !== access.generation)
        return { kind: "stale_generation" } as const;
      const occurred_at = instant(time);
      const task =
        attempt.task !== undefined && attempt.task.length <= inputLimits.id
          ? attempt.task
          : null;
      const event: TaskAttemptRejected = {
        kind: "TaskAttemptRejected",
        entity_version: 1,
        occurred_at,
        attempted_kind: attempt.kind,
        task_id: task,
        violations: [
          {
            field: "event",
            received: {
              kind: attempt.kind,
              occurred_at,
              input: { schema: attempt.schema },
              ...(task === null ? {} : { task_id: task }),
            },
            code: "validation",
          },
        ],
      };
      record(writer, authority.actor, {
        outcome: "rejected",
        refusal: {
          profile: authority.profile,
          reason: "validation",
          event,
          fromVersion: attempt.version ?? null,
        },
      });
      return { kind: "recorded" } as const;
    });
  } finally {
    spans.deliver();
  }
}

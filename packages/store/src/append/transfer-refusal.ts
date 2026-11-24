import type { Instant, ProfileId, TaskId, Version } from "@todo/domain";
import type { TaskAttemptRejected } from "@todo/domain/history";
import type { Actor } from "../authority/actor.ts";
import type { WriteLease } from "../sqlite/transactions.ts";
import { type DependencyError, storedWitness } from "./facts.ts";
import { record } from "./log.ts";

export type TaskMutation = Pick<
  TaskAttemptRejected,
  "attempted_kind"
>["attempted_kind"];

export function recordMutationRefusal(
  writer: WriteLease,
  target: {
    readonly actor: Actor;
    readonly profile: ProfileId;
    readonly task: TaskId | null;
    readonly version: Version | null;
    readonly time: Instant;
  },
  kind: TaskMutation,
  reason: string,
  received: TaskAttemptRejected["violations"][number]["received"],
  witness?: DependencyError,
) {
  record(writer, target.actor, {
    outcome: "rejected",
    refusal: {
      profile: target.profile,
      reason,
      fromVersion: target.version,
      event: {
        kind: "TaskAttemptRejected",
        entity_version: 1,
        occurred_at: target.time,
        attempted_kind: kind,
        task_id: target.task,
        ...(witness ? { details: storedWitness(witness, received) } : {}),
        violations: [{ field: "event", received, code: reason }],
      },
    },
  });
}

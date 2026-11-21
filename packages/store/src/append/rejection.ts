import { Instant, type ProfileId, Version } from "@todo/domain";
import { Schema } from "effect";
import { instantInput, type TaskCommand, taskIdInput } from "./command.ts";
import {
  type DependencyError,
  storedWitness,
  type TaskAttemptRejected,
  type TaskRefusalReason,
  transitionEvents,
} from "./facts.ts";

const receivedJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Json),
);
const readVersion = Schema.decodeUnknownOption(Version);
const parseInstant = Schema.decodeUnknownSync(Instant);
const readTarget = Schema.decodeUnknownOption(
  Schema.Struct({ id: taskIdInput }),
);
const readDependent = Schema.decodeUnknownOption(
  Schema.Struct({ dependent_id: taskIdInput }),
);

const attemptedKind = {
  CreateTask: "TaskCreated",
  EditTask: "TaskEdited",
  DeleteTask: "TaskDeleted",
  AddDependency: "DependencyAdded",
  RemoveDependency: "DependencyRemoved",
} as const satisfies Record<
  Exclude<TaskCommand["kind"], "TransitionTask">,
  TaskAttemptRejected["attempted_kind"]
>;

function boundedReceived(input: object) {
  const text = JSON.stringify(input);
  return text.length > 32_768
    ? { truncated: true, characters: text.length }
    : receivedJson(text);
}

function attemptedTaskId(command: TaskCommand) {
  if (command.kind === "AddDependency" || command.kind === "RemoveDependency") {
    const dependent = readDependent(command);
    return dependent._tag === "Some" ? dependent.value.dependent_id : null;
  }
  const target = readTarget(command);
  return target._tag === "Some" ? target.value.id : null;
}

export class Refusal extends Error {
  readonly event: TaskAttemptRejected;
  readonly fromVersion: Version | null;

  constructor(
    readonly reason: TaskRefusalReason,
    readonly generation: number,
    readonly profile: ProfileId | null,
    command: TaskCommand,
    occurredAt: Instant,
    readonly witness?: DependencyError,
    stale = false,
    readonly responseMessage?: string,
  ) {
    super(reason);
    const redact = stale || profile === null;
    const expected =
      !redact && command.kind !== "CreateTask"
        ? readVersion(command.expectedVersion)
        : undefined;
    this.fromVersion = expected?._tag === "Some" ? expected.value : null;
    const time = Schema.is(instantInput)(occurredAt)
      ? occurredAt
      : parseInstant(new Date().toISOString());
    const received = redact
      ? null
      : boundedReceived(
          reason === "conflict" && command.kind === "EditTask"
            ? {
                kind: "TaskEdited",
                task_id: command.id,
                from_version: command.expectedVersion,
                occurred_at: time,
                changes: command.changes,
              }
            : command,
        );
    this.event = {
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: time,
      attempted_kind:
        command.kind === "TransitionTask"
          ? (transitionEvents[command.action] ?? "TaskCompleted")
          : attemptedKind[command.kind],
      task_id: redact ? null : attemptedTaskId(command),
      ...(witness && !redact
        ? { details: storedWitness(witness, received) }
        : {}),
      violations: [
        {
          field: "event",
          received,
          code: reason,
        },
      ],
    };
  }
}

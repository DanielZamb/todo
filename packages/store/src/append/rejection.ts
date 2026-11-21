import { Instant, type ProfileId, Version } from "@todo/domain";
import { Schema } from "effect";
import { instantInput, type TaskCommand, taskIdInput } from "./command.ts";
import type { TaskAttemptRejected, TaskRefusalReason } from "./facts.ts";

const receivedJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Json),
);
const readVersion = Schema.decodeUnknownOption(Version);
const parseInstant = Schema.decodeUnknownSync(Instant);

function boundedReceived(command: TaskCommand) {
  const text = JSON.stringify(command);
  return text.length > 32_768
    ? { truncated: true, characters: text.length }
    : receivedJson(text);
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
  ) {
    super(reason);
    const redact = reason === "stale_generation" || profile === null;
    const target = Schema.decodeUnknownOption(
      Schema.Struct({ id: taskIdInput }),
    )(command);
    const expected =
      !redact && command.kind === "EditTask"
        ? readVersion(command.expectedVersion)
        : undefined;
    this.fromVersion = expected?._tag === "Some" ? expected.value : null;
    this.event = {
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: Schema.is(instantInput)(occurredAt)
        ? occurredAt
        : parseInstant(new Date().toISOString()),
      attempted_kind:
        command.kind === "CreateTask" ? "TaskCreated" : "TaskEdited",
      task_id: !redact && target._tag === "Some" ? target.value.id : null,
      violations: [
        {
          field: "event",
          received: redact ? null : boundedReceived(command),
          code: reason,
        },
      ],
    };
  }
}

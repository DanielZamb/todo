import { Instant, ProfileId, TaskId, Version } from "@todo/domain";
import { Schema } from "effect";
import type { ReadLease } from "../sqlite/transactions.ts";
import { deadline, receiptKey } from "./deadline.ts";

/** A Task the scheduler may act on, and the Instant it acts at. */
export interface Candidate {
  readonly id: TaskId;
  readonly profile_id: ProfileId;
  readonly version: Version;
  readonly title: string;
  readonly at: Instant;
}

const decodeCandidates = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      id: TaskId,
      profile_id: ProfileId,
      version: Version,
      title: Schema.NonEmptyString,
      at: Instant,
    }),
  ),
);

// Candidate 15 read every Task in id order (`projection.ts` `readTasks`), so
// Tasks that become due in one pass are handled in id order.
const instants = (
  status: "open" | "snoozed",
  field: "due_at" | "scheduled_at",
) =>
  `SELECT id, profile_id, version, json_extract(payload, '$.title') AS title,
          json_extract(payload, '$.${field}.utc') AS at
     FROM tasks
    WHERE json_extract(payload, '$.deleted_at') IS NULL
      AND json_extract(payload, '$.status') = '${status}'
      AND json_extract(payload, '$.${field}.kind') = 'instant'
    ORDER BY id COLLATE BINARY`;

/** Open Tasks with an Instant due time, due or not. A date-only due is not one. */
export function openInstantDues(reader: ReadLease): readonly Candidate[] {
  return decodeCandidates(reader.all(instants("open", "due_at")));
}

/** Snoozed Tasks with an Instant scheduled time, due or not. */
export function snoozedInstants(reader: ReadLease): readonly Candidate[] {
  return decodeCandidates(reader.all(instants("snoozed", "scheduled_at")));
}

/**
 * Whether a ReminderFired is already committed for this Task and this due
 * Instant. Candidate 15 asked this of the whole Operation log by Task id, in
 * any Profile (a Task that was moved keeps the reminders it already had);
 * `task_history` answers it by the Task's keys, one lookup per Profile.
 */
export function reminded(reader: ReadLease, task: Candidate): boolean {
  return (
    reader.all(
      `SELECT 1 FROM task_history history
         JOIN op_log operation ON operation.seq = history.seq
        WHERE history.profile IN (SELECT id FROM profiles)
          AND history.task_id = ?
          AND operation.outcome = 'committed'
          AND json_extract(operation.event, '$.kind') = 'ReminderFired'
          AND json_extract(operation.event, '$.task_id') = ?
          AND json_extract(operation.event, '$.due_at') = ?
        LIMIT 1`,
      task.id,
      task.id,
      receiptKey(task.at),
    ).length > 0
  );
}

/** Snoozed Tasks whose scheduled Instant has been reached. */
export function dueWakes(reader: ReadLease, time: number) {
  return snoozedInstants(reader).filter((task) => deadline(task.at) <= time);
}

/** Open Tasks whose due Instant has been reached and that were not reminded of it. */
export function dueReminders(reader: ReadLease, time: number) {
  return openInstantDues(reader).filter(
    (task) => deadline(task.at) <= time && !reminded(reader, task),
  );
}

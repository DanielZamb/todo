import { Instant, ProfileId } from "@todo/domain";
import { Schema } from "effect";
import { openInstantDues, reminded } from "../scheduled/due.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

/**
 * How many open Tasks are waiting for a reminder: not deleted, with an Instant
 * due time, and no committed ReminderFired for that Task and that Instant. A
 * due time still ahead counts, as in candidate 15 (`scheduled-work.ts`
 * `pendingReminders`); it is the set `nextScheduledWake` reads its open dues
 * from.
 */
export function readPendingReminders(reader: ReadLease): number {
  return openInstantDues(reader).filter((task) => !reminded(reader, task))
    .length;
}

/** The newest ReminderFired the Operation log holds. */
export interface LastReminderFired {
  readonly seq: number;
  readonly profile: ProfileId | null;
  readonly time: Instant | null;
}

const decodeLast = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      seq: Schema.Int,
      profile: Schema.NullOr(ProfileId),
      time: Schema.NullOr(Instant),
    }),
  ),
);

/**
 * The newest committed ReminderFired, or the newest committed
 * TaskHistoryRedacted row whose `original_kind` is ReminderFired (a Purge
 * redacts a reminder's row but it was still the last one fired), or null.
 * `time` is the row's own `occurred_at`. Candidate 15
 * `store/diagnostics.ts:336-344`.
 */
export function readLastReminderFired(
  reader: ReadLease,
): LastReminderFired | null {
  const [row] = decodeLast(
    reader.all(
      `SELECT seq, profile, json_extract(event, '$.occurred_at') AS time
         FROM op_log
        WHERE outcome = 'committed'
          AND (json_extract(event, '$.kind') = 'ReminderFired'
               OR (json_extract(event, '$.kind') = 'TaskHistoryRedacted'
                   AND json_extract(event, '$.original_kind') = 'ReminderFired'))
        ORDER BY seq DESC
        LIMIT 1`,
    ),
  );
  return row ?? null;
}

import { Instant, ProfileId } from "@todo/domain";
import { Schema } from "effect";
import type { ReadLease } from "../sqlite/transactions.ts";

/** How many recent operations Diagnostics lists. */
export const diagnosticRecentOperationLimit = 100;

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const decodeCounts = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({ total: count, committed: count, rejected: count }),
  ),
);
const decodeNumber = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ count })),
);
const decodeSeq = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ seq: count })),
);

/** How many rows the Operation log holds, and how many were committed or rejected. */
export function readOperationCounts(reader: ReadLease) {
  const [row] = decodeCounts(
    reader.all(
      `SELECT count(*) AS total,
              coalesce(sum(outcome = 'committed'), 0) AS committed,
              coalesce(sum(outcome = 'rejected'), 0) AS rejected
         FROM op_log`,
    ),
  );
  return row ?? { total: 0, committed: 0, rejected: 0 };
}

/**
 * How many rows happened after `since`, by their own `occurred_at` (a row at
 * exactly `since` is not after it). Candidate 15 asked this of the last minute
 * for its rate; `julianday` reads an Instant of any number of fractional digits.
 */
export function readOperationsSince(reader: ReadLease, since: Instant): number {
  const [row] = decodeNumber(
    reader.all(
      `SELECT count(*) AS count FROM op_log
        WHERE julianday(json_extract(event, '$.occurred_at')) > julianday(?)`,
      since,
    ),
  );
  return row?.count ?? 0;
}

/** The newest `seq` of the Operation log, 0 when it is empty. */
export function readNewestSeq(reader: ReadLease): number {
  const [row] = decodeSeq(
    reader.all("SELECT coalesce(max(seq), 0) AS seq FROM op_log"),
  );
  return row?.seq ?? 0;
}

/** One row of the Operation log, as Diagnostics shows it. */
export interface RecentOperation {
  readonly seq: number;
  /** The kind the operation was about: a redacted or rejected row names the attempted kind. */
  readonly type: string;
  readonly profile: ProfileId | null;
  readonly outcome: "committed" | "rejected";
  readonly time: Instant | null;
}

const decodeRecent = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      seq: count,
      type: Schema.NonEmptyString,
      profile: Schema.NullOr(ProfileId),
      outcome: Schema.Literals(["committed", "rejected"]),
      time: Schema.NullOr(Instant),
    }),
  ),
);

/**
 * The newest operations, newest first, at most `limit`. A redacted row names
 * the kind it was attempted as, or else the kind it was; a rejected Task
 * attempt names the kind that was attempted; a row that names none is
 * `Unknown`. Candidate 15 `store/diagnostics.ts:251-259`.
 */
export function readRecentOperations(
  reader: ReadLease,
  limit = diagnosticRecentOperationLimit,
): readonly RecentOperation[] {
  return decodeRecent(
    reader.all(
      `SELECT seq,
              coalesce(CASE
                WHEN json_extract(event, '$.kind') = 'TaskHistoryRedacted'
                  THEN coalesce(json_extract(event, '$.attempted_kind'), json_extract(event, '$.original_kind'))
                WHEN json_extract(event, '$.kind') = 'TaskAttemptRejected'
                  THEN json_extract(event, '$.attempted_kind')
                ELSE json_extract(event, '$.kind')
              END, 'Unknown') AS type,
              profile,
              outcome,
              json_extract(event, '$.occurred_at') AS time
         FROM op_log
        ORDER BY seq DESC
        LIMIT ?`,
      limit,
    ),
  );
}

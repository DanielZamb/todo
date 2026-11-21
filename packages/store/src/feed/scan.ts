import type { ProfileId } from "@todo/domain";
import { CommittedOperation } from "@todo/domain/history";
import { Schema } from "effect";
import type { ReadLease } from "../sqlite/transactions.ts";

const pageSize = 128;
const metadata = { operation: "stream", statement: "stream.tail" } as const;
const decodeRow = Schema.decodeUnknownSync(
  Schema.Struct({
    seq: Schema.Int,
    barrier: Schema.Literals([0, 1]),
    entry: Schema.NullOr(Schema.fromJsonString(CommittedOperation)),
  }),
);

export type FeedScan = {
  readonly entries: readonly (typeof CommittedOperation.Type)[];
  readonly scannedThrough: number;
  readonly crossedGeneration: boolean;
};

export function scanCommitted(
  lease: ReadLease,
  profile: ProfileId,
  after: number,
  through: number,
): FeedScan {
  const rows = lease.measureRead({ stage: "database", metadata }, () =>
    lease.all(
      `SELECT seq,
         coalesce(outcome = 'committed' AND (
           kind IN ('DatabaseRestored', 'TaskPurged') OR
           (kind = 'TaskHistoryRedacted' AND json_extract(event, '$.original_kind') = 'TaskPurged')
         ), 0) AS barrier,
         CASE WHEN profile = ? AND outcome = 'committed' AND kind IS NOT 'TaskPurged'
         THEN json_object(
           'seq', seq, 'actor', actor, 'profile', profile, 'event', json(event),
           'from_version', from_version, 'to_version', to_version,
           'outcome', outcome, 'reason', reason
         ) END AS entry
       FROM (
         SELECT seq, actor, profile, event, from_version, to_version, outcome, reason,
           json_extract(event, '$.kind') AS kind
         FROM op_log WHERE seq > ? AND seq <= ? ORDER BY seq LIMIT ?
       )
       ORDER BY seq`,
      profile,
      after,
      through,
      pageSize,
    ),
  );
  return lease.measureRead({ stage: "history_decode", metadata }, () => {
    const entries: (typeof CommittedOperation.Type)[] = [];
    let scannedThrough =
      rows.length === pageSize ? after : Math.max(after, through);
    let crossedGeneration = false;
    try {
      for (const raw of rows) {
        const { seq, barrier, entry } = decodeRow(raw);
        scannedThrough = Math.max(scannedThrough, seq);
        crossedGeneration ||= barrier === 1;
        if (entry !== null) entries.push(entry);
      }
    } catch {
      throw new Error("Invalid committed feed record");
    }
    return { entries, scannedThrough, crossedGeneration };
  });
}

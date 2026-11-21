import { type ProfileId, Recurrence, SeriesId } from "@todo/domain";
import { Schema } from "effect";
import type { ReadLease } from "../sqlite/transactions.ts";

const rule = Schema.decodeUnknownSync(
  Schema.Struct({
    id: SeriesId,
    recurrence: Schema.fromJsonString(Recurrence),
  }),
);

export function readLiveSeries(lease: ReadLease, profile: ProfileId) {
  return lease
    .all(
      `SELECT id, json_extract(payload, '$.recurrence') AS recurrence
       FROM series
       WHERE profile_id = ? AND json_type(payload, '$.deleted_at') = 'null'`,
      profile,
    )
    .map((row) => rule(row));
}

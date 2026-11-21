import type { ProfileId, TaskId } from "@todo/domain";
import { OpLogEntry } from "@todo/domain/history";
import { Schema } from "effect";
import type { ReadLease } from "../sqlite/transactions.ts";

export const taskHistorySql = `SELECT op.seq, op.actor, op.profile, op.event,
  op.from_version, op.to_version, op.outcome, op.reason
  FROM task_history AS key
  CROSS JOIN op_log AS op
  WHERE key.profile = ? AND key.task_id = ?
    AND op.seq = key.seq AND op.profile = key.profile
  ORDER BY key.seq`;

const eventRow = Schema.decodeUnknownSync(
  Schema.StructWithRest(
    Schema.Struct({ event: Schema.fromJsonString(Schema.Unknown) }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
);
const decodeEntry = Schema.decodeUnknownSync(OpLogEntry);

/** Bind the Profile authorized by the server in this Read cut. */
export function readTaskHistory(
  lease: ReadLease,
  profile: ProfileId,
  id: TaskId,
) {
  const rows = lease.measureRead(
    {
      stage: "database",
      metadata: { operation: "history", statement: "store.read" },
    },
    () => lease.all(taskHistorySql, profile, id),
  );
  return lease.measureRead(
    {
      stage: "history_decode",
      metadata: { operation: "history", statement: "store.read" },
    },
    () => rows.map((row) => decodeEntry(eventRow(row))),
  );
}

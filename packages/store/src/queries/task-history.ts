import type { ProfileId, TaskId } from "@todo/domain";
import { ActedOpLogEntry } from "@todo/domain/history";
import { Schema } from "effect";
import type { ReadLease } from "../sqlite/transactions.ts";

const columns = `op.seq, op.actor, op.actor_kind, op.actor_label, op.profile, op.event,
  op.from_version, op.to_version, op.outcome, op.reason`;
const taskHistoryTarget = `SELECT ${columns}
  FROM task_history AS key
  CROSS JOIN op_log AS op
  WHERE key.profile = ? AND key.task_id = ?
    AND op.seq = key.seq AND op.profile = key.profile`;
export const taskHistorySql = `${taskHistoryTarget} ORDER BY key.seq`;

const eventRow = Schema.decodeUnknownSync(
  Schema.StructWithRest(
    Schema.Struct({ event: Schema.fromJsonString(Schema.Unknown) }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
);
const decodeEntry = Schema.decodeUnknownSync(ActedOpLogEntry);
// A row with no Token label has no `actor_label` key, not a null one.
const materialize = (row: unknown) => {
  const { actor_label, ...rest } = eventRow(row);
  return decodeEntry(actor_label === null ? rest : { ...rest, actor_label });
};

export function historyEntry(lease: ReadLease, seq: number) {
  const [row] = lease.all(
    `SELECT ${columns} FROM op_log AS op WHERE op.seq = ?`,
    seq,
  );
  return row === undefined ? null : materialize(row);
}

export function taskHistoryEntry(
  lease: ReadLease,
  profile: ProfileId,
  id: TaskId,
  seq: number,
) {
  const [row] = lease.all(
    `${taskHistoryTarget} AND key.seq = ?`,
    profile,
    id,
    seq,
  );
  return row === undefined ? null : materialize(row);
}

export function allHistory(lease: ReadLease) {
  return lease
    .all(`SELECT ${columns} FROM op_log AS op ORDER BY op.seq`)
    .map(materialize);
}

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
    () => rows.map(materialize),
  );
}

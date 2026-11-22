import { TaskId } from "@todo/domain";
import { Schema } from "effect";
import type { ReadLease } from "../sqlite/transactions.ts";

const decodeIds = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ id: TaskId })),
);

export function readPurgedTaskIds(reader: ReadLease) {
  return decodeIds(reader.all("SELECT id FROM purged_tasks ORDER BY id")).map(
    ({ id }) => id,
  );
}

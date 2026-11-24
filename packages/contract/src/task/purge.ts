import { Instant, SnapshotId, Task } from "@todo/domain";
import { Schema } from "effect";
import { operationPositionField } from "../history/position.ts";
import { InvalidTaskInput } from "../http/errors.ts";

export const PurgeReport = Schema.Union([
  Schema.Struct({
    generated_at: Instant,
    status: Schema.Literal("would_purge"),
    dry_run: Schema.Literal(true),
  }),
  Schema.Struct({
    generated_at: Instant,
    status: Schema.Literal("deleted"),
    ...operationPositionField,
  }),
]).annotate({ identifier: "PurgeReport" });

export const PurgeRequiresDelete = Schema.Struct({
  ...InvalidTaskInput.fields,
  message: Schema.Literal("validation"),
  latest: Task,
}).annotate({ httpApiStatus: 422, identifier: "PurgeRequiresDelete" });

/**
 * A stored Snapshot, or the folder that holds them, fails its integrity check,
 * so Purge stopped before it committed. The Snapshot id is its own field, so a
 * caller maps on `code` and never parses the message. `details` always
 * exists; `snapshot_id` is there when the refusal names a stored Snapshot, and
 * absent when it is about the folder.
 */
export const PurgeStoppedBySnapshot = Schema.Struct({
  ...InvalidTaskInput.fields,
  code: Schema.Literal("invalid_snapshot"),
  details: Schema.Struct({ snapshot_id: Schema.optionalKey(SnapshotId) }),
}).annotate({ httpApiStatus: 422, identifier: "PurgeStoppedBySnapshot" });

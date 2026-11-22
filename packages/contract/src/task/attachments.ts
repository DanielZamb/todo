import { ImageMime, Instant, ProfileId, TaskId, Version } from "@todo/domain";
import { Schema } from "effect";
import { operationPositionField } from "../history/position.ts";

export const AttachmentImage = Schema.Struct({
  mime_type: ImageMime,
  data: Schema.String,
});
export type AttachmentImage = typeof AttachmentImage.Type;

export const AttachManyRow = Schema.Struct({
  task_id: Schema.NullOr(TaskId),
  from_version: Schema.NullOr(Version),
  current_version: Schema.NullOr(Version),
  outcome: Schema.Literals(["attached", "unchanged", "rejected"]),
  attached: Schema.Int,
  error: Schema.optionalKey(
    Schema.Struct({
      exit_code: Schema.Literals([1, 2, 3, 4]),
      exit_meaning: Schema.Literals([
        "runtime failure",
        "validation or usage",
        "not found or auth missing",
        "Conflict",
      ]),
      code: Schema.String,
      message: Schema.String,
      details: Schema.optionalKey(
        Schema.Struct({
          current_version: Schema.NullOr(Version),
          profile: Schema.optionalKey(
            Schema.Struct({ id: ProfileId, name: Schema.String }),
          ),
          task_id: Schema.optionalKey(Schema.String),
          recovery: Schema.optionalKey(Schema.String),
        }),
      ),
    }),
  ),
});
export type AttachManyRow = typeof AttachManyRow.Type;

export const AttachManyReport = Schema.Struct({
  ...operationPositionField,
  generated_at: Instant,
  dry_run: Schema.Boolean,
  items: Schema.Array(AttachManyRow),
  totals: Schema.Struct({
    attached: Schema.Int,
    unchanged: Schema.Int,
    rejected: Schema.Int,
  }),
});
export type AttachManyReport = typeof AttachManyReport.Type;

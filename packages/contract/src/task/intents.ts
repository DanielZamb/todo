import { Version } from "@todo/domain";
import { Schema } from "effect";

export { CreateTask, EditTask, TaskPatch } from "@todo/domain";

export const TransitionTask = Schema.Struct({
  from_version: Version,
  action: Schema.Literals(["complete", "cancel", "reopen"]),
});
export type TransitionTask = typeof TransitionTask.Type;

export const DeletePreviewConfirmationDescription =
  "Confirm with the Version you sent for the preview (confirm_from_version) and the returned fingerprint. The Task in a preview is the projected result; its Version is not the one to send.";
export const DeleteConfirmationVersion = Version.annotate({
  description: DeletePreviewConfirmationDescription,
});

export const DeleteTask = Schema.Struct({
  from_version: Version.annotate({
    description: DeletePreviewConfirmationDescription,
  }),
  with_dependencies: Schema.optionalKey(Schema.Boolean),
  dry_run: Schema.optionalKey(Schema.Boolean),
  dependency_fingerprint: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
  ),
});
export type DeleteTask = typeof DeleteTask.Type;

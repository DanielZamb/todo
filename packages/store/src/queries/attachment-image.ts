import type { AttachmentId, ProfileId, TaskId } from "@todo/domain";
import type { ManagedAttachments } from "../attachments/managed-files.ts";
import { readVisibleTask } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

export function readAttachmentImage(
  reader: ReadLease,
  profile: ProfileId,
  taskId: TaskId,
  attachmentId: AttachmentId,
  files: ManagedAttachments,
) {
  const task = readVisibleTask(reader, profile, taskId);
  if (!task) return { kind: "missing_task" } as const;
  const attachment = task.attachments?.find(({ id }) => id === attachmentId);
  const image =
    attachment === undefined ? null : files.read(attachment, task.id);
  return image === null
    ? ({ kind: "missing_image" } as const)
    : ({ kind: "image", image } as const);
}

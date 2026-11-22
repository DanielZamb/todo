import type { AttachmentId, ProfileId, TaskId } from "@todo/domain";
import { readVisibleTask } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

export function selectAttachmentImage(
  reader: ReadLease,
  profile: ProfileId,
  taskId: TaskId,
  attachmentId: AttachmentId,
) {
  const task = readVisibleTask(reader, profile, taskId);
  if (!task) return { kind: "missing_task" } as const;
  const attachment = task.attachments?.find(({ id }) => id === attachmentId);
  return attachment === undefined
    ? ({ kind: "missing_image" } as const)
    : ({ kind: "selected", attachment, task: task.id } as const);
}

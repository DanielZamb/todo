import type { Task } from "@todo/domain";
import type { ManagedAttachments } from "../attachments/managed-files.ts";
import { newAttachmentId } from "./initial-attachments.ts";

export function copyAttachments(
  files: ManagedAttachments,
  source: Task,
  target: Pick<Task, "id" | "profile_id">,
  created: (() => void)[],
) {
  return source.attachments?.map((attachment) => {
    const id = newAttachmentId();
    if (!files.managedLocation(attachment, source.id))
      return { ...attachment, id };
    const image = files.read(attachment, source.id);
    if (!image) throw new Error("Managed Attachment is unavailable for Copy");
    const { path, remove } = files.write({
      id,
      profile: target.profile_id,
      task: target.id,
      bytes: Buffer.from(image.data, "base64"),
      mime: image.mime_type,
    });
    created.push(remove);
    return { ...attachment, id, path };
  });
}

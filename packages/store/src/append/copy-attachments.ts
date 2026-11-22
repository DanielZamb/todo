import type { Attachment, Task } from "@todo/domain";
import type { ManagedAttachments } from "../attachments/managed-files.ts";
import { newAttachmentId } from "./initial-attachments.ts";

type Image = NonNullable<ReturnType<ManagedAttachments["read"]>>;

/**
 * Gives every Attachment of the source a fresh id. A managed image is read and
 * handed to `place`, which says what the copy refers to; a file or link keeps
 * its reference. This is the one place that knows which Attachments are managed.
 */
function copiedAttachments(
  files: ManagedAttachments,
  source: Task,
  place: (
    attachment: Attachment,
    id: Attachment["id"],
    image: Image,
  ) => Attachment,
) {
  let managed_image_count = 0;
  let managed_image_bytes = 0;
  const attachments = source.attachments?.map((attachment) => {
    const id = newAttachmentId();
    if (!files.managedLocation(attachment, source.id))
      return { ...attachment, id };
    const image = files.read(attachment, source.id);
    if (!image) throw new Error("Managed Attachment is unavailable for Copy");
    managed_image_count += 1;
    managed_image_bytes += Buffer.from(image.data, "base64").length;
    return place(attachment, id, image);
  });
  return { attachments, managed_image_count, managed_image_bytes };
}

export function copyAttachments(
  files: ManagedAttachments,
  source: Task,
  target: Pick<Task, "id" | "profile_id">,
  created: (() => void)[],
) {
  return copiedAttachments(files, source, (attachment, id, image) => {
    const { path, remove } = files.write({
      id,
      profile: target.profile_id,
      task: target.id,
      bytes: Buffer.from(image.data, "base64"),
      mime: image.mime_type,
    });
    created.push(remove);
    return { ...attachment, id, path };
  }).attachments;
}

/**
 * What a Copy would do to the managed images, read without writing a file:
 * the copy keeps the source's references, and its count and bytes are what the
 * real Copy would write.
 */
export function previewCopyAttachments(
  files: ManagedAttachments,
  source: Task,
) {
  return copiedAttachments(files, source, (attachment, id) => ({
    ...attachment,
    id,
  }));
}

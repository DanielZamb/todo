import { Schema } from "effect";
import { type Attachment, absoluteFilePath } from "../entities/attachment.ts";
import { AttachmentId, Version } from "../entities/ids.ts";
import {
  inputLimits,
  limitedItems,
  NonEmptyNameInput,
  TaskIdInput,
} from "./limits.ts";

const path = Schema.NonEmptyString.check(
  Schema.isPattern(absoluteFilePath),
  Schema.isMaxLength(inputLimits.path),
);
const url = Schema.NonEmptyString.check(
  Schema.isPattern(/^[a-z][a-z\d+.-]*:[^\s]*$/i),
  Schema.isMaxLength(inputLimits.url),
);
const fields = {
  label: Schema.optionalKey(NonEmptyNameInput),
  name: Schema.optionalKey(NonEmptyNameInput),
};

const AttachmentLocation = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("file"), path }),
  Schema.Struct({ kind: Schema.Literal("image"), path }),
  Schema.Struct({ kind: Schema.Literal("link"), url }),
]);

export const AttachmentInput = Schema.Union([
  Schema.Struct({ ...AttachmentLocation.members[0].fields, ...fields }),
  Schema.Struct({ ...AttachmentLocation.members[1].fields, ...fields }),
  Schema.Struct({ ...AttachmentLocation.members[2].fields, ...fields }),
]);
export type AttachmentInput = typeof AttachmentInput.Type;

export function validAttachmentLocation(
  location: typeof AttachmentLocation.Type,
) {
  if (location.kind !== "link") return true;
  if (
    Array.from(location.url).some((character) => {
      const code = character.charCodeAt(0);
      return code <= 32 || code === 127;
    })
  )
    return false;
  try {
    const uri = new URL(location.url);
    return !["http:", "https:"].includes(uri.protocol) || uri.hostname !== "";
  } catch {
    return false;
  }
}

export function sameAttachment(a: AttachmentInput, b: AttachmentInput) {
  return (
    a.kind === b.kind &&
    (a.kind === "link" && b.kind === "link"
      ? a.url === b.url
      : "path" in a && "path" in b && a.path === b.path) &&
    a.label === b.label &&
    a.name === b.name
  );
}

export const AttachTask = Schema.Struct({
  name: fields.name,
  from_version: Version,
  location: AttachmentLocation,
  label: fields.label,
});
const attachmentTarget = {
  from_version: Version,
  attachment_id: AttachmentId.check(Schema.isMaxLength(inputLimits.id)),
};
export const DetachTask = Schema.Struct(attachmentTarget);
export const LabelAttachment = Schema.Struct({
  ...attachmentTarget,
  label: Schema.NullOr(NonEmptyNameInput),
});

export function withAttachmentLabel(
  attachment: Attachment,
  label: string | null,
): Attachment {
  const { label: _previous, ...rest } = attachment;
  return label === null ? rest : { ...rest, label };
}
export const attachmentImageLimit = 20 * 1024 * 1024;
export const ImageMime = Schema.Literals([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);
export type ImageMime = typeof ImageMime.Type;
export const UploadAttachment = Schema.Struct({
  from_version: Version,
  name: fields.name,
  mime_type: ImageMime,
  data: Schema.NonEmptyString.check(
    Schema.isMaxLength(Math.ceil(attachmentImageLimit / 3) * 4),
  ),
  label: fields.label,
});

export const AttachManyItem = Schema.Struct({
  task_id: TaskIdInput,
  from_version: Version,
  attachments: limitedItems(
    AttachmentInput,
    inputLimits.attachmentsPerTask,
  ).check(Schema.isMinLength(1)),
});
export const AttachManyRequest = Schema.Struct({
  items: limitedItems(Schema.Json, 1_000),
  dry_run: Schema.optionalKey(Schema.Boolean),
});

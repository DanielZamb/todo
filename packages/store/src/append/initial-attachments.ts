import { statSync } from "node:fs";
import {
  AttachmentId,
  type AttachmentInput,
  type Instant,
  validAttachmentLocation,
} from "@todo/domain";
import { Schema } from "effect";

const attachmentId = Schema.decodeUnknownSync(AttachmentId);
export const newAttachmentId = () => attachmentId(crypto.randomUUID());

export function validAttachmentReference(input: AttachmentInput) {
  if (input.kind === "link") return validAttachmentLocation(input);
  try {
    return statSync(input.path).isFile();
  } catch {
    return false;
  }
}

export function newAttachment<T extends AttachmentInput>(
  input: T,
  added_at: Instant,
) {
  return { ...input, id: newAttachmentId(), added_at };
}

export function resolveInitialAttachments(
  inputs: readonly AttachmentInput[],
  added_at: Instant,
) {
  if (!inputs.every(validAttachmentReference)) return null;
  return inputs.map((input) => newAttachment(input, added_at));
}

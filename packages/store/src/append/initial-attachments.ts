import { statSync } from "node:fs";
import { AttachmentId, type CreateTaskInput, type Instant } from "@todo/domain";
import { Schema } from "effect";

const attachmentId = Schema.decodeUnknownSync(AttachmentId);

type Input = NonNullable<CreateTaskInput["attachments"]>[number];

function validReference(input: Input) {
  if (input.kind !== "link") {
    try {
      return statSync(input.path).isFile();
    } catch {
      return false;
    }
  }

  if (
    Array.from(input.url).some(
      (character) =>
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  )
    return false;
  try {
    const url = new URL(input.url);
    return (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.hostname !== ""
    );
  } catch {
    return false;
  }
}

export function resolveInitialAttachments(
  inputs: readonly Input[],
  added_at: Instant,
) {
  if (!inputs.every(validReference)) return null;
  return inputs.map((input) => ({
    ...input,
    id: attachmentId(crypto.randomUUID()),
    added_at,
  }));
}

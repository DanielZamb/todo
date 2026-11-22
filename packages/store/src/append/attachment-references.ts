import {
  type AttachmentInput,
  type Instant,
  sameAttachment,
  type Task,
} from "@todo/domain";
import type { WriteLease } from "../sqlite/transactions.ts";
import { changedAttachments, commitAttachments } from "./attachment-facts.ts";
import { newAttachment } from "./initial-attachments.ts";

export function missingAttachmentReferences(
  task: Task,
  inputs: readonly AttachmentInput[],
) {
  const seen: AttachmentInput[] = [...(task.attachments ?? [])];
  const missing: AttachmentInput[] = [];
  for (const input of inputs) {
    if (seen.some((entry) => sameAttachment(entry, input))) continue;
    seen.push(input);
    missing.push(input);
  }
  return missing;
}

export function appendAttachmentReferences(
  writer: WriteLease,
  access: Parameters<typeof commitAttachments>[1],
  before: Task,
  missing: readonly AttachmentInput[],
  clock: () => Instant,
) {
  let task = before;
  let seq: number | undefined;
  for (const input of missing) {
    const at = clock();
    const after = changedAttachments(task, at, [
      ...(task.attachments ?? []),
      newAttachment(input, at),
    ]);
    seq = commitAttachments(writer, access, "AttachmentAdded", task, after);
    task = after;
  }
  return { task, seq };
}

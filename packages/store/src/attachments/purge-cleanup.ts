import type { HistoricalTask } from "@todo/domain/history";
import { Schema } from "effect";
import type { ReadLease, WriteLease } from "../sqlite/transactions.ts";
import type { ManagedAttachments } from "./managed-files.ts";

const key = Schema.String.check(Schema.isPattern(/^(?:[a-f0-9]{2})+$/u));
const entries = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      profile_key: key,
      task_key: key,
    }),
  ),
);
export const hexKey = (value: string) =>
  Buffer.from(value, "utf8").toString("hex");

export function queueTaskCleanup(
  writer: WriteLease,
  files: ManagedAttachments,
  task: HistoricalTask,
) {
  const taskKey = hexKey(task.id);
  const profiles = new Set([hexKey(task.profile_id)]);
  for (const attachment of task.attachments ?? []) {
    const location = files.managedLocation(attachment, task.id);
    if (location) profiles.add(location.profile);
  }
  for (const profile of profiles) {
    writer.run(
      "INSERT INTO attachment_cleanup(profile_key, task_key) VALUES (?, ?) ON CONFLICT DO NOTHING",
      profile,
      taskKey,
    );
  }
}

export function pendingCleanup(reader: ReadLease) {
  return reader.all("SELECT 1 FROM attachment_cleanup LIMIT 1").length !== 0;
}

export function eraseQueuedAttachments(
  writer: WriteLease,
  files: ManagedAttachments,
) {
  for (const { profile_key, task_key } of entries(
    writer.all(
      "SELECT profile_key, task_key FROM attachment_cleanup ORDER BY profile_key, task_key",
    ),
  )) {
    files.eraseTaskDirectory(profile_key, task_key);
    writer.run(
      "DELETE FROM attachment_cleanup WHERE profile_key = ? AND task_key = ?",
      profile_key,
      task_key,
    );
  }
}

import type { OpLogEntry } from "@todo/contract";

const labels = {
  DependencyAdded: "Dependency added",
  DependencyRemoved: "Dependency removed",
  AttachmentAdded: "Attachment added",
  AttachmentRemoved: "Attachment removed",
  TaskCreated: "Created",
  TaskEdited: "Edited",
  TaskCompleted: "Completed",
  TaskCancelled: "Cancelled",
  TaskReopened: "Reopened",
  TaskMovedIn: "Moved",
  TaskMovedOut: "Moved",
  TaskDeleted: "Deleted",
  TaskPurged: "Purged",
  TaskReverted: "Reverted",
  ReminderFired: "Reminder",
  ProfileDeleted: "Profile deleted",
  ProfileDeletionRejected: "Profile deletion refused",
  AuthChanged: "Access changed",
  DatabaseRestored: "Snapshot restored",
  AuthAttemptRejected: "Access attempt",
} satisfies Record<
  Exclude<
    OpLogEntry["event"]["kind"],
    "TaskHistoryRedacted" | "TaskAttemptRejected"
  >,
  string
>;

function historyLabel(event: OpLogEntry["event"]) {
  switch (event.kind) {
    case "TaskAttemptRejected":
      return labels[event.attempted_kind];
    case "TaskHistoryRedacted":
      if (event.attempted_kind !== null) return labels[event.attempted_kind];
      return event.original_kind === "TaskAttemptRejected"
        ? "Change attempted"
        : labels[event.original_kind];
    case "TaskCreated":
      return event.copied_from
        ? `Copied from ${event.copied_from.profile_name} / ${event.copied_from.source_task_id}`
        : labels.TaskCreated;
    case "TaskMovedIn":
    case "TaskMovedOut":
      return event.original_seq === null
        ? labels[event.kind]
        : labels.TaskReverted;
    default:
      return labels[event.kind];
  }
}

const refusalReasons = new Map([
  ["conflict", "The task changed before this attempt was saved."],
  ["validation", "Some values were not valid for this change."],
  ["auth", "This attempt did not have permission to change the task."],
  ["profile_mismatch", "The task belongs to another Profile."],
  ["task_purged", "The task's content was erased by Purge."],
  ["invalid_revert", "This change cannot be reverted."],
  ["not_found", "The task was no longer available."],
]);

const relativeTime = new Intl.RelativeTimeFormat(undefined, {
  numeric: "always",
});
const absoluteTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "full",
  timeStyle: "long",
});
const intervals = [
  ["year", 31_536_000],
  ["month", 2_592_000],
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
] as const;

function relativeHistoryTime(instant: Date, now: number) {
  const seconds = (instant.getTime() - now) / 1000;
  for (const [unit, size] of intervals)
    if (Math.abs(seconds) >= size)
      return relativeTime.format(Math.trunc(seconds / size), unit);
  return "Just now";
}

export function HistoryRecord({
  entry,
  now,
}: {
  entry: OpLogEntry;
  now: number;
}) {
  const { seq, event, outcome } = entry;
  const instant = new Date(event.occurred_at);
  return (
    <li data-seq={seq} data-rejected={outcome === "rejected" || undefined}>
      <div className="history-record-heading">
        <strong>{historyLabel(event)}</strong>
        <time dateTime={event.occurred_at} title={absoluteTime.format(instant)}>
          {relativeHistoryTime(instant, now)}
        </time>
      </div>
      {outcome === "rejected" && (
        <p>
          Rejected attempt.{" "}
          {refusalReasons.get(entry.reason) ??
            "This attempt could not be saved."}
        </p>
      )}
      {event.kind === "TaskHistoryRedacted" && <p>Content erased by Purge.</p>}
    </li>
  );
}

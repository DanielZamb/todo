import type { ActedOpLogEntry } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import {
  actorText,
  canRevert,
  type EntryContext,
  type EntryLine,
  entryLines,
  refusalReasons,
} from "./history-content.ts";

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
    ActedOpLogEntry["event"]["kind"],
    "TaskHistoryRedacted" | "TaskAttemptRejected"
  >,
  string
>;

function historyLabel(event: ActedOpLogEntry["event"]) {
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

// What the entries of one Task need to say their lines: the Task, and the live snapshot's titles for the Tasks they name.
export type HistoryContext = Pick<EntryContext, "task" | "title">;

const noContext: HistoryContext = { task: "", title: (id) => id };

// The lines of an entry: the values and changes in one list (a field, then what it was and what it is), every other line
// as its own block, in the order the entry gives them.
function EntryBody({ lines }: { lines: readonly EntryLine[] }) {
  const groups: (EntryLine | EntryLine[])[] = [];
  for (const line of lines) {
    const field =
      line.kind === "value" || line.kind === "change" || line.kind === "status";
    const last = groups.at(-1);
    if (field && Array.isArray(last)) last.push(line);
    else groups.push(field ? [line] : line);
  }
  return groups.map((group, index) => {
    const key = `${index}`;
    if (Array.isArray(group))
      return (
        <dl className="history-changes" key={key}>
          {group.map((line) => (
            <div
              key={
                line.kind === "status"
                  ? "status"
                  : line.kind === "note" || line.kind === "subject"
                    ? line.kind
                    : `${line.kind}-${"field" in line ? line.field : ""}`
              }
            >
              {line.kind === "value" && (
                <>
                  <dt>{line.field}</dt>
                  <dd>{line.value}</dd>
                </>
              )}
              {line.kind === "change" && (
                <>
                  <dt>{line.field}</dt>
                  <dd>
                    <del>{line.before}</del>
                    <span aria-hidden="true"> → </span>
                    <span className="sr-only"> changed to </span>
                    <span>{line.after}</span>
                  </dd>
                </>
              )}
              {line.kind === "status" && (
                <>
                  <dt>Status</dt>
                  <dd>
                    <del>{line.before}</del>
                    <span aria-hidden="true"> → </span>
                    <span className="sr-only"> changed to </span>
                    <span>{line.after}</span>
                  </dd>
                </>
              )}
            </div>
          ))}
        </dl>
      );
    if (group.kind === "subject")
      return (
        <p className="history-subject" key={key}>
          {group.text}
        </p>
      );
    if (group.kind === "dependency")
      return (
        <p className="history-line" key={key}>
          {group.sign}: {group.dependent} depends on {group.blocker}
        </p>
      );
    if (group.kind === "attachment")
      return (
        <p className="history-line" key={key}>
          {group.sign} attachment: {group.name} ({group.attachment})
        </p>
      );
    return group.kind === "note" ? (
      <p className="history-line" key={key}>
        {group.text}
      </p>
    ) : null;
  });
}

export function HistoryRecord({
  entry,
  now,
  context = noContext,
  reverted = new Set(),
}: {
  entry: ActedOpLogEntry;
  now: number;
  context?: HistoryContext;
  reverted?: ReadonlySet<number>;
}) {
  const { seq, event, outcome } = entry;
  const instant = new Date(event.occurred_at);
  const actor = actorText(entry);
  return (
    <li data-seq={seq} data-rejected={outcome === "rejected" || undefined}>
      <div className="history-record-heading">
        <strong>{historyLabel(event)}</strong>
        <time dateTime={event.occurred_at} title={absoluteTime.format(instant)}>
          {relativeHistoryTime(instant, now)}
        </time>
      </div>
      <p className="history-actor" title={actor.title}>
        by {actor.text}
      </p>
      {outcome === "rejected" && (
        <p>
          Rejected attempt.{" "}
          {refusalReasons.get(entry.reason) ??
            "This attempt could not be saved."}
        </p>
      )}
      {event.kind === "TaskHistoryRedacted" && <p>Content erased by Purge.</p>}
      <EntryBody lines={entryLines(entry, context)} />
      {canRevert(entry, reverted) && (
        <div className="history-revert">
          <Button
            type="button"
            aria-disabled="true"
            title="Not available yet"
            onClick={(clicked) => clicked.preventDefault()}
          >
            Revert
          </Button>
          <small>Not available yet</small>
        </div>
      )}
    </li>
  );
}

import type { ActedOpLogEntry } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  commitLayout,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import {
  actorText,
  canRevert,
  type EntryContext,
  type EntryLine,
  entryLines,
  refusalReasons,
} from "./history-content.ts";
import { historyInteraction } from "./history-interactions.ts";
import { canSubmitRevert } from "./history-revert-state.ts";
import { taskInteraction } from "./task-write.ts";
import type { HistoryRevertControl } from "./use-history-revert.ts";
import "./lifecycle-dialogs.css";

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

function keyedWitnesses(
  witnesses: readonly {
    readonly id: string;
    readonly title: string;
    readonly status?: string;
  }[],
) {
  const counts = new Map<string, number>();
  return witnesses.map((witness) => {
    const seen = counts.get(witness.id) ?? 0;
    counts.set(witness.id, seen + 1);
    return {
      key: seen === 0 ? witness.id : `${witness.id}:${seen}`,
      witness,
    };
  });
}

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
  revert,
  profiler,
}: {
  entry: ActedOpLogEntry;
  now: number;
  context?: HistoryContext;
  reverted?: ReadonlySet<number>;
  revert?: HistoryRevertControl;
  profiler?: ShellProfiler;
}) {
  const [expanded, setExpanded] = useState(false);
  const card = useRef<HTMLLIElement>(null);
  const expandReceipt = useRef<ShellInteraction | undefined>(undefined);
  useLayoutEffect(() => {
    const pending = expandReceipt.current;
    if (!pending) return;
    expandReceipt.current = undefined;
    card.current?.getBoundingClientRect();
    commitLayout(pending, "completed");
  });
  useEffect(
    () => () => {
      expandReceipt.current?.end("superseded");
      expandReceipt.current = undefined;
    },
    [],
  );
  const { seq, event, outcome } = entry;
  const instant = new Date(event.occurred_at);
  const actor = actorText(entry);
  const revertAllowed = canRevert(entry, reverted);
  const revertBusy = revert?.busySeq === seq;
  const revertEnabled =
    revert !== undefined &&
    canSubmitRevert({
      canWrite: revert.canWrite,
      busy: revert.busySeq !== undefined,
      version: revert.hasVersion ? (1 as never) : undefined,
      entry,
      reverted,
    });
  const activeRefusal =
    revert?.refusal?.seq === seq ? revert.refusal : undefined;
  return (
    <li
      ref={card}
      data-seq={seq}
      data-rejected={outcome === "rejected" || undefined}
    >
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
      <div className="history-record-actions">
        <Button
          type="button"
          className="shell-control history-record-toggle"
          aria-expanded={expanded}
          onClick={(clicked) => {
            expandReceipt.current?.end("superseded");
            expandReceipt.current = taskInteraction(
              profiler,
              historyInteraction.expand,
              clicked.nativeEvent,
            );
            setExpanded((value) => !value);
          }}
        >
          {expanded ? "Hide details" : "Details"}
        </Button>
      </div>
      {expanded && (
        <dl className="history-record-details">
          <div>
            <dt>Sequence</dt>
            <dd>#{seq}</dd>
          </div>
          <div>
            <dt>Event</dt>
            <dd>{event.kind}</dd>
          </div>
          <div>
            <dt>Outcome</dt>
            <dd>{outcome}</dd>
          </div>
          <div>
            <dt>Actor</dt>
            <dd>{actor.text}</dd>
          </div>
          <div>
            <dt>Recorded</dt>
            <dd>{absoluteTime.format(instant)}</dd>
          </div>
        </dl>
      )}
      {revertAllowed && (
        <div className="history-revert">
          <Button
            type="button"
            data-testid="revert-button"
            disabled={!revertEnabled}
            title={
              !revert
                ? "Revert is unavailable"
                : !revert.canWrite
                  ? "Offline: reconnect to revert"
                  : !revert.hasVersion
                    ? "Task version unavailable"
                    : "Revert this change"
            }
            onClick={(clicked) => revert?.onRevert(entry, clicked.nativeEvent)}
          >
            {revertBusy ? "Reverting…" : "Revert"}
          </Button>
          {revert && !revert.canWrite && <small>Offline</small>}
        </div>
      )}
      {activeRefusal && (
        <div
          className="revert-refusal"
          role="alert"
          data-testid="revert-refusal"
        >
          <p>{activeRefusal.message}</p>
          {activeRefusal.advice && <p>{activeRefusal.advice}</p>}
          {activeRefusal.witnesses.length > 0 && (
            <ul>
              {keyedWitnesses(activeRefusal.witnesses).map(
                ({ key, witness }) => (
                  <li key={key}>
                    {witness.title}
                    {witness.status ? ` (${witness.status})` : ""}
                  </li>
                ),
              )}
            </ul>
          )}
          <div className="revert-refusal-actions">
            {activeRefusal.kind === "conflict" && revert && (
              <Button
                type="button"
                data-testid="revert-reload"
                onClick={() => revert.onReload()}
              >
                Reload
              </Button>
            )}
            {revert && (
              <Button type="button" onClick={() => revert.onDismissRefusal()}>
                Dismiss
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

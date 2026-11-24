import type { ActedOpLogEntry, OpLogEntry } from "@todo/contract";

// What a History entry says beyond its label and time, read-only, from what the History read already carries (candidate
// 16's `history.ts`: editedChanges, historyDependencies, rejectionReason, canRevertHistory). Pure: the lines are data, the
// components draw them. Hidden values are never drawn: an attachment's target and the External id are named, not shown.
type Event = OpLogEntry["event"];
type Time = NonNullable<
  Extract<Event, { kind: "TaskEdited" }>["before"]["due_at"]
>;

export type EntryContext = {
  /** The Task whose History this is. */
  readonly task: string;
  /** A Task's title from the live snapshot, or its id when the snapshot does not hold it. */
  readonly title: (id: string) => string;
  readonly locale?: string;
};

export type EntryLine =
  // Another Task's event in this Task's History: whose it is.
  | { readonly kind: "subject"; readonly text: string }
  // A value the event sets, with no before (the Task's own creation).
  | { readonly kind: "value"; readonly field: string; readonly value: string }
  | {
      readonly kind: "change";
      readonly field: string;
      readonly before: string;
      readonly after: string;
    }
  | {
      readonly kind: "dependency";
      readonly sign: "Added" | "Removed";
      readonly dependent: string;
      readonly blocker: string;
    }
  | {
      readonly kind: "attachment";
      readonly sign: "Added" | "Removed";
      readonly name: string;
      readonly attachment: string;
    }
  | {
      readonly kind: "status";
      readonly before: string;
      readonly after: string;
    }
  | { readonly kind: "note"; readonly text: string };

// ICU puts a narrow no-break space before AM and PM; a plain space reads and compares the same everywhere.
const plain = (value: string) => value.replace(/\u202f/g, " ");

export function historyTime(value: Time | null, locale?: string) {
  if (value === null) return "None";
  if (value.kind === "date")
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeZone: "UTC",
    }).format(new Date(`${value.date}T12:00:00Z`));
  return `${plain(
    new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: value.time_zone,
    }).format(new Date(value.utc)),
  )} · ${value.time_zone}`;
}

const text = (value: string | null) => (value === null ? "None" : `"${value}"`);

const names = (tags: readonly { readonly name: string }[]) =>
  tags.length === 0
    ? "None"
    : tags
        .map((tag) => text(tag.name))
        .sort()
        .join(", ");

type Edited = Extract<Event, { kind: "TaskEdited" }>;

function editedChanges(event: Edited, locale?: string): EntryLine[] {
  const lines: EntryLine[] = [];
  const add = (field: string, before: string, after: string) => {
    if (before !== after) lines.push({ kind: "change", field, before, after });
  };
  const { before, after } = event;
  add("Title", before.title, after.title);
  if (before.description !== after.description)
    add("Description", text(before.description), text(after.description));
  add("Priority", before.priority, after.priority);
  add("Source", before.source, after.source);
  if (before.project_id !== after.project_id)
    add(
      "Project",
      text(event.project_before?.name ?? null),
      text(event.project_after?.name ?? null),
    );
  if (
    JSON.stringify([...before.tags].sort()) !==
    JSON.stringify([...after.tags].sort())
  )
    add("Tags", names(event.tags_before), names(event.tags_after));
  if (JSON.stringify(before.due_at) !== JSON.stringify(after.due_at))
    add(
      "Due",
      historyTime(before.due_at, locale),
      historyTime(after.due_at, locale),
    );
  if (
    JSON.stringify(before.scheduled_at) !== JSON.stringify(after.scheduled_at)
  )
    add(
      "Scheduled",
      historyTime(before.scheduled_at, locale),
      historyTime(after.scheduled_at, locale),
    );
  add(
    "Energy",
    before.energy?.toString() ?? "None",
    after.energy?.toString() ?? "None",
  );
  add(
    "Estimate",
    before.estimate_min === null ? "None" : `${before.estimate_min} min`,
    after.estimate_min === null ? "None" : `${after.estimate_min} min`,
  );
  const recurrence = (series: Edited["series_before"]) =>
    series === null || series.deleted_at !== null ? null : series.recurrence;
  const was = recurrence(event.series_before);
  const now = recurrence(event.series_after);
  const describe = (value: typeof was) =>
    value === null
      ? "None"
      : `${value.rrule}; starts ${historyTime(value.dtstart, locale)}${
          value.exdate.length
            ? `; excludes ${value.exdate.map((time) => historyTime(time, locale)).join(", ")}`
            : ""
        }`;
  if (JSON.stringify(was) !== JSON.stringify(now))
    add("Recurrence", describe(was), describe(now));
  // The External id is a hidden value: a change is named, never shown.
  if ((before.external_id ?? null) !== (after.external_id ?? null))
    lines.push({ kind: "note", text: "External id changed" });
  return lines;
}

type Edge = { readonly dependent_id: string; readonly blocker_id: string };

function dependencyChanges(event: Event): {
  added: readonly Edge[];
  removed: readonly Edge[];
} {
  switch (event.kind) {
    case "DependencyAdded":
      return { added: [event], removed: [] };
    case "DependencyRemoved":
      return { added: [], removed: [event] };
    case "TaskCreated":
    case "TaskDeleted":
    case "TaskMovedOut":
    case "TaskReverted":
      return event.entity_version === 2
        ? event.dependencies
        : { added: [], removed: [] };
    default:
      return { added: [], removed: [] };
  }
}

type Attachments = readonly {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly label?: string;
}[];

function attachmentLines(
  before: Attachments | undefined,
  after: Attachments | undefined,
): EntryLine[] {
  const was = before ?? [];
  const now = after ?? [];
  const line = (sign: "Added" | "Removed", attachment: Attachments[number]) =>
    ({
      kind: "attachment",
      sign,
      // The label, else the name, else the kind: never the target.
      name: attachment.label ?? attachment.name ?? "Attachment",
      attachment: attachment.kind,
    }) as const;
  return [
    ...now
      .filter(({ id }) => !was.some((each) => each.id === id))
      .map((each) => line("Added", each)),
    ...was
      .filter(({ id }) => !now.some((each) => each.id === id))
      .map((each) => line("Removed", each)),
  ];
}

// The Task an event is about, when it names one.
function subjectOf(event: Event): { id: string; title: string } | undefined {
  switch (event.kind) {
    case "TaskCreated":
    case "TaskMovedIn":
    case "TaskMovedOut":
      return event.task;
    case "TaskEdited":
    case "TaskCompleted":
    case "TaskCancelled":
    case "TaskReopened":
    case "TaskDeleted":
    case "TaskPurged":
    case "AttachmentAdded":
    case "AttachmentRemoved":
      return event.before;
    default:
      return undefined;
  }
}

export const refusalReasons = new Map([
  ["conflict", "The task changed before this attempt was saved."],
  ["validation", "Some values were not valid for this change."],
  ["auth", "This attempt did not have permission to change the task."],
  ["profile_mismatch", "The task belongs to another Profile."],
  ["task_purged", "The task's content was erased by Purge."],
  ["invalid_revert", "This change cannot be reverted."],
  ["not_found", "The task was no longer available."],
]);

export function entryLines(entry: OpLogEntry, context: EntryContext) {
  const { event } = entry;
  const lines: EntryLine[] = [];
  const subject = subjectOf(event);
  const other = subject !== undefined && subject.id !== context.task;
  if (other) lines.push({ kind: "subject", text: subject.title });
  if (event.kind === "TaskCreated" && !other) {
    lines.push({ kind: "value", field: "Title", value: event.task.title });
    lines.push({
      kind: "value",
      field: "Priority",
      value: event.task.priority,
    });
  }
  if (event.kind === "TaskEdited")
    lines.push(...editedChanges(event, context.locale));
  if (
    event.kind === "TaskCompleted" ||
    event.kind === "TaskCancelled" ||
    event.kind === "TaskReopened"
  )
    lines.push({
      kind: "status",
      before: event.before.status,
      after: event.after.status,
    });
  if (event.kind === "AttachmentAdded" || event.kind === "AttachmentRemoved")
    lines.push(
      ...attachmentLines(event.before.attachments, event.after.attachments),
    );
  if (event.kind === "TaskReverted")
    lines.push({ kind: "note", text: `Reverts change ${event.original_seq}` });
  if (event.kind === "ReminderFired")
    lines.push({
      kind: "value",
      field: "Due",
      value: plain(
        new Intl.DateTimeFormat(context.locale, {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "UTC",
        }).format(new Date(event.due_at)),
      ),
    });
  const { added, removed } = dependencyChanges(event);
  for (const [sign, edges] of [
    ["Added", added],
    ["Removed", removed],
  ] as const)
    for (const edge of edges)
      lines.push({
        kind: "dependency",
        sign,
        dependent: context.title(edge.dependent_id),
        blocker: context.title(edge.blocker_id),
      });
  if (event.kind === "TaskAttemptRejected") {
    const witness = event.details?.witness;
    if (witness) lines.push({ kind: "note", text: witness.message });
    else
      for (const { field, code } of event.violations)
        lines.push({ kind: "note", text: `${field}: ${code}` });
  }
  return lines;
}

// Which entries can be reverted: the ones c16 offers Revert for, and not one a later entry already reverted.
const revertable: ReadonlySet<string> = new Set([
  "AttachmentAdded",
  "AttachmentRemoved",
  "DependencyAdded",
  "DependencyRemoved",
  "TaskEdited",
  "TaskCompleted",
  "TaskCancelled",
  "TaskReopened",
  "TaskMovedIn",
  "TaskDeleted",
  "TaskReverted",
]);

export function revertedSequences(entries: readonly OpLogEntry[]) {
  const reverted = new Set<number>();
  for (const entry of entries) {
    if (entry.outcome !== "committed") continue;
    const { event } = entry;
    if (event.kind === "TaskReverted") reverted.add(event.original_seq);
    if (
      (event.kind === "TaskMovedIn" || event.kind === "TaskMovedOut") &&
      event.original_seq !== null
    )
      reverted.add(event.original_seq);
  }
  return reverted;
}

export function canRevert(entry: OpLogEntry, reverted: ReadonlySet<number>) {
  return (
    entry.outcome === "committed" &&
    !reverted.has(entry.seq) &&
    revertable.has(entry.event.kind)
  );
}

export type HistoryActor = Pick<
  ActedOpLogEntry,
  "actor_kind" | "actor_label"
> & {
  readonly actor: string;
};

const knownLegacyActors = new Set([
  "owner",
  "anonymous",
  "scheduler",
  "snapshot-restore",
]);

// Who did it: the server-recorded kind and Token label when present; an unlabelled legacy row falls back to the
// known historical literals or truncates an opaque actor id with the full id on hover.
export function actorText(entry: HistoryActor): {
  readonly text: string;
  readonly title?: string;
} {
  switch (entry.actor_kind) {
    case "token": {
      const label = entry.actor_label?.trim();
      return { text: label ? `token ${label}` : "token" };
    }
    case "session":
    case "owner":
    case "scheduler":
    case "anonymous":
      return { text: entry.actor_kind };
    case "unknown": {
      const raw = entry.actor.trim();
      if (!raw) return { text: "unknown" };
      if (knownLegacyActors.has(raw)) return { text: raw };
      return raw.length > 8
        ? { text: raw.slice(0, 8), title: raw }
        : { text: raw };
    }
  }
}

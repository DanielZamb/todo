import { OpLogEntry } from "@todo/contract";
import { Schema } from "effect";

// One decoded History entry of every kind a Profile's History can hold, with every nested shape (a Task snapshot with
// attachments of each kind, a Series, a Project, Tags, the Dependency changes, a rejection's witness), built through the
// contract's own schema. Used by the projection tests of P2 56ed3610.
const profile = "profile-1";
const taskId = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111";
const otherId = "5c1f3a7e-0b1c-4d2e-9a3b-222222222222";
const at = "2030-11-24T14:00:00.000Z";
const date = { kind: "date", date: "2030-11-25" };
const instant = { kind: "instant", utc: at, time_zone: "America/Bogota" };

const snapshot = (over: Record<string, unknown> = {}) => ({
  title: "Prepare launch notes",
  description: "Summarize the headline changes",
  project_id: "project-1",
  priority: "P1",
  scheduled_at: instant,
  due_at: date,
  energy: 2,
  estimate_min: 45,
  source: "manual",
  tags: ["tag-1"],
  attachments: [
    {
      id: "attachment-1",
      name: "notes.txt",
      label: "notes",
      added_at: at,
      kind: "file",
      path: "/tmp/fixture-notes.txt",
    },
    {
      id: "attachment-2",
      added_at: at,
      kind: "image",
      path: "/tmp/fixture-image.png",
      byte_size: 2048,
    },
    {
      id: "attachment-3",
      label: "ticket",
      added_at: at,
      kind: "link",
      url: "https://example.test/ticket/27",
    },
  ],
  external_id: "release-planning-27",
  id: taskId,
  profile_id: profile,
  entity_version: 1,
  row_version: 3,
  status: "open",
  occurrence: null,
  created_at: at,
  updated_at: at,
  completed_at: null,
  deleted_at: null,
  ...over,
});
const occurrence = {
  id: "occurrence-1",
  series_id: "series-1",
  date: "2030-11-24",
  time: date,
};
const project = {
  id: "project-1",
  profile_id: profile,
  name: "Launch",
  created_at: at,
  updated_at: at,
};
const tag = { id: "tag-1", profile_id: profile, name: "writing" };
const series = {
  id: "series-1",
  profile_id: profile,
  entity_version: 1,
  row_version: 2,
  recurrence: {
    dtstart: instant,
    rrule: "FREQ=WEEKLY;BYDAY=MO",
    exdate: [date],
  },
  task: {
    title: "Prepare launch notes",
    description: null,
    project_id: "project-1",
    priority: "P1",
    scheduled_at: instant,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "manual",
    tags: ["tag-1"],
  },
  created_at: at,
  updated_at: at,
  deleted_at: null,
};
const edge = { profile_id: profile, dependent_id: taskId, blocker_id: otherId };
const dependencies = {
  added: [edge],
  removed: [{ ...edge, blocker_id: "5c1f3a7e-0b1c-4d2e-9a3b-333333333333" }],
  versions: [{ id: taskId, from_version: 1, to_version: 2, updated_at: at }],
};
const event = { entity_version: 1, occurred_at: at };
const before = snapshot();
const after = snapshot({ title: "Prepare the launch notes", row_version: 4 });

const committed = (seq: number, body: Record<string, unknown>) => ({
  seq,
  actor: "0123456789abcdef0123456789abcdef",
  profile,
  from_version: 3,
  event: body,
  to_version: 4,
  outcome: "committed",
  reason: null,
});
const rejected = (seq: number, body: Record<string, unknown>) => ({
  seq,
  actor: "owner",
  profile,
  from_version: 3,
  event: body,
  to_version: null,
  outcome: "rejected",
  reason: "conflict",
});

const rows = [
  committed(1, {
    ...event,
    kind: "TaskCreated",
    copied_from: {
      profile_id: "profile-2",
      profile_name: "Other",
      source_task_id: otherId,
    },
    task: before,
    series: null,
    project,
    tags: [tag],
  }),
  committed(2, {
    ...event,
    entity_version: 2,
    kind: "TaskCreated",
    dependencies,
    task: before,
    series,
    project,
    tags: [tag],
  }),
  committed(3, {
    ...event,
    kind: "TaskEdited",
    before,
    after,
    series_before: series,
    series_after: null,
    project_before: project,
    project_after: null,
    tags_before: [tag],
    tags_after: [],
  }),
  committed(4, {
    ...event,
    kind: "TaskCompleted",
    before,
    after: snapshot({ status: "done", completed_at: at }),
    next_occurrences: [snapshot({ id: otherId, occurrence })],
  }),
  committed(5, {
    ...event,
    kind: "TaskCancelled",
    before,
    after: snapshot({ status: "cancelled" }),
    next_occurrences: [],
  }),
  committed(6, { ...event, kind: "TaskReopened", before, after }),
  committed(7, {
    ...event,
    entity_version: 2,
    kind: "TaskDeleted",
    dependencies,
    before,
    after: snapshot({ deleted_at: at }),
  }),
  committed(8, { ...event, kind: "AttachmentAdded", before, after }),
  committed(9, { ...event, kind: "AttachmentRemoved", before, after }),
  committed(10, { ...event, kind: "TaskPurged", task_id: taskId, before }),
  committed(11, {
    ...event,
    entity_version: 2,
    kind: "TaskReverted",
    dependencies,
    original_seq: 3,
    tasks: [{ before, after }],
    series: [{ before: series, after: null }],
  }),
  committed(12, {
    ...event,
    entity_version: 2,
    kind: "TaskMovedOut",
    dependencies,
    move_id: "move-1",
    original_seq: null,
    task: before,
  }),
  committed(13, {
    ...event,
    kind: "TaskMovedIn",
    project,
    tags: [tag],
    move_id: "move-1",
    original_seq: 12,
    task: after,
  }),
  committed(14, {
    ...event,
    kind: "DependencyAdded",
    dependent_id: taskId,
    blocker_id: otherId,
    from_version: 3,
    to_version: 4,
  }),
  committed(15, {
    ...event,
    kind: "DependencyRemoved",
    dependent_id: taskId,
    blocker_id: otherId,
    from_version: 4,
    to_version: 5,
  }),
  committed(16, {
    ...event,
    kind: "ReminderFired",
    task_id: taskId,
    due_at: at,
    task_version: 3,
    title: "Prepare launch notes",
  }),
  committed(17, {
    ...event,
    kind: "AuthChanged",
    action: "issueToken",
    credential_id: "credential-1",
  }),
  committed(18, {
    ...event,
    kind: "ProfileDeleted",
    profile: { id: profile, name: "Work", created_at: at, updated_at: at },
    access_token_ids: ["credential-1"],
  }),
  committed(19, {
    ...event,
    kind: "DatabaseRestored",
    generation: "g-2",
    snapshot_id: "snapshot-1",
  }),
  committed(20, {
    ...event,
    kind: "TaskHistoryRedacted",
    original_kind: "TaskReverted",
    attempted_kind: null,
    task_ids: [taskId],
    replay: {
      dependencies,
      tasks: [{ before, after: null }],
      series: [{ before: series, after: null }],
      projects: [project],
      tags: [tag],
      versions: [{ id: taskId, version: 3 }],
      series_versions: [{ id: "series-1", version: 2 }],
    },
  }),
  rejected(21, {
    ...event,
    kind: "TaskAttemptRejected",
    attempted_kind: "TaskEdited",
    task_id: taskId,
    violations: [{ field: "title", received: "", code: "too_short" }],
    details: { witness: null, truncated: true, total: 40 },
  }),
  rejected(22, {
    ...event,
    kind: "TaskAttemptRejected",
    attempted_kind: "DependencyAdded",
    task_id: taskId,
    violations: [],
    details: {
      witness: {
        generated_at: at,
        message: "A Task that is blocked cannot be started.",
        exit_code: 2,
        exit_meaning: "validation or usage",
        code: "blocked",
        details: { task_id: taskId, blockers: [before] },
      },
      truncated: false,
      total: 1,
    },
  }),
  rejected(23, {
    ...event,
    kind: "AuthAttemptRejected",
    action: "signIn",
    code: "auth",
    detail: "invalid_passphrase",
  }),
  rejected(24, {
    ...event,
    kind: "ProfileDeletionRejected",
    code: "profile_not_empty",
    visible_task_count: 3,
  }),
];

/** Decoded entries: every kind of event, committed and rejected. */
export const entries = rows.map((row) =>
  Schema.decodeUnknownSync(OpLogEntry)(row),
);

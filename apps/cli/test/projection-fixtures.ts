import { SeriesRule, TaskRead, TaskWrite } from "@todo/contract";
import { Schema } from "effect";

// Decoded server objects with every nested shape a CLI command prints, built through the contract's own schemas (so each
// is a real decoded value, with brands and checks) and used by the projection tests of P2 56ed3610.
const profile = "profile-1";
const taskId = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111";
const blockerId = "5c1f3a7e-0b1c-4d2e-9a3b-222222222222";
const dependentId = "5c1f3a7e-0b1c-4d2e-9a3b-333333333333";
const seriesId = "series-1";
export const ids = { profile, taskId, blockerId, dependentId, seriesId };

export const taskFields = {
  title: "Prepare launch notes",
  description: "Summarize the headline changes",
  project_id: "project-1",
  priority: "P1",
  scheduled_at: {
    kind: "instant",
    utc: "2030-11-24T14:00:00.000Z",
    time_zone: "America/Bogota",
  },
  due_at: { kind: "date", date: "2030-11-25" },
  energy: 2,
  estimate_min: 45,
  source: "manual",
  tags: ["tag-2", "tag-1"],
  external_id: "release-planning-27",
  id: taskId,
  profile_id: profile,
  version: 3,
  status: "open",
  occurrence: {
    id: "occurrence-1",
    series_id: seriesId,
    date: "2030-11-24",
    time: { kind: "date", date: "2030-11-24" },
  },
  created_at: "2030-11-20T12:00:00.000Z",
  updated_at: "2030-11-21T12:30:15.000Z",
  completed_at: null,
  deleted_at: null,
};

export const attachments = [
  {
    id: "attachment-1",
    name: "notes.txt",
    label: "notes",
    added_at: "2030-11-20T12:01:00.000Z",
    kind: "file",
    path: "/tmp/fixture-notes.txt",
  },
  {
    id: "attachment-2",
    added_at: "2030-11-20T12:02:00.000Z",
    kind: "image",
    path: "/tmp/fixture-image.png",
    byte_size: 2048,
  },
  {
    id: "attachment-3",
    label: "ticket",
    added_at: "2030-11-20T12:03:00.000Z",
    kind: "link",
    url: "https://example.test/ticket/27",
  },
];

/** A Task as `show` reads it: the graph facts, the search spans, the attachments of every kind, an Occurrence of a Series. */
export const task = Schema.decodeUnknownSync(TaskRead)({
  ...taskFields,
  attachments,
  depends_on: [blockerId],
  blocks: [dependentId],
  ready: false,
  blocked: true,
  remaining_energy: { energy: 4, unweighted: 1 },
  search_matches: [
    { field: "title", start: 0, end: 7 },
    { field: "description", start: 10, end: 19 },
  ],
});

export const series = Schema.decodeUnknownSync(SeriesRule)({
  id: seriesId,
  recurrence: {
    dtstart: {
      kind: "instant",
      utc: "2030-11-24T14:00:00.000Z",
      time_zone: "America/Bogota",
    },
    rrule: "FREQ=WEEKLY;BYDAY=MO",
    exdate: [{ kind: "date", date: "2030-12-01" }],
  },
});

/** The cut the CLI prints a Task against: the catalog's names, and the Series the Occurrence belongs to. */
export const cut = {
  profile_id: task.profile_id,
  catalog: {
    projects: [{ id: "project-1", profile_id: profile, name: "Launch" }],
    tags: [
      { id: "tag-1", profile_id: profile, name: "writing" },
      { id: "tag-2", profile_id: profile, name: "ops" },
    ],
  },
  series: new Map([[series.id, series]]),
} as never;

/** What a write replies: the Task, both kinds of Dependency warning and the position the write reached. */
export const write = Schema.decodeUnknownSync(TaskWrite)({
  ...taskFields,
  attachments,
  operation_position: { generation: "g-1", seq: 42 },
  dependency_warnings: [
    {
      code: "many_dependencies",
      message:
        "This Task depends on 31 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.",
      dependent_id: taskId,
      count: 31,
    },
    {
      code: "redundant_dependency",
      message: "This Dependency is already implied by a longer path.",
      dependent_id: taskId,
      blocker_id: blockerId,
      path: [taskId, dependentId, blockerId],
    },
  ],
});

/** What a delete replies: the deleted Task, the Dependencies it removed, the Versions that changed, and the position. */
export const removal = {
  ...taskFields,
  attachments,
  legacy_series_detached: true,
  deleted_at: "2030-11-22T10:00:00.000Z",
  removed_dependencies: [
    { profile_id: profile, dependent_id: taskId, blocker_id: blockerId },
    { profile_id: profile, dependent_id: dependentId, blocker_id: taskId },
  ],
  affected_versions: [
    {
      id: dependentId,
      from_version: 2,
      to_version: 3,
      updated_at: "2030-11-22T10:00:00.000Z",
    },
  ],
  dependency_fingerprint: "a".repeat(64),
  confirm_from_version: 3,
  dry_run: false,
};
export const removed = Schema.decodeUnknownSync(TaskWrite)({
  ...removal,
  operation_position: { generation: "g-1", seq: 43 },
});
/** The same reply with no position: `rm` then prints one line, as candidate 15 does. */
export const removedNoPosition = Schema.decodeUnknownSync(TaskWrite)(removal);

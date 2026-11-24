import {
  ActedOpLogEntry,
  CredentialInfo,
  DiagnosticsSnapshot,
  IssuedCredential,
  OpLogEntry,
  RecordingCompare,
  RecordingExport,
  RecordingReceipt,
  RecordingRunList,
  RecordingShow,
  Task,
} from "@todo/contract";
import { SnapshotManifest } from "@todo/domain";
import { Schema } from "effect";

export const instant = "2026-11-21T09:19:48Z";
export const edited = {
  id: "task-1",
  profile_id: "work",
  title: "Edited Task",
  description: null,
  project_id: null,
  priority: "P2",
  scheduled_at: null,
  due_at: null,
  energy: 3,
  estimate_min: null,
  source: "manual",
  tags: [],
  version: 2,
  status: "open",
  occurrence: null,
  created_at: instant,
  updated_at: instant,
  completed_at: null,
  deleted_at: null,
} as const;

export const task = Schema.decodeUnknownSync(Task)(edited);
export const newTask = Schema.decodeUnknownSync(Task)({
  ...edited,
  version: 1,
});
const { version: _version, ...taskFields } = edited;
export const after = { ...taskFields, entity_version: 1, row_version: 2 };
export const before = { ...after, title: "Original Task", row_version: 1 };

export const committed = {
  seq: 2,
  actor: "owner",
  profile: "work",
  from_version: 1,
  to_version: 2,
  outcome: "committed",
  reason: null,
  event: {
    kind: "TaskEdited",
    entity_version: 1,
    occurred_at: instant,
    before,
    after,
    series_before: null,
    series_after: null,
    project_before: null,
    project_after: null,
    tags_before: [],
    tags_after: [],
  },
};

export const rejected = {
  seq: 3,
  actor: "owner",
  profile: "work",
  from_version: 1,
  to_version: null,
  outcome: "rejected",
  reason: "conflict",
  event: {
    kind: "TaskAttemptRejected",
    entity_version: 1,
    occurred_at: instant,
    attempted_kind: "TaskEdited",
    task_id: "task-1",
    violations: [{ field: "from_version", received: 1, code: "conflict" }],
  },
};
export const history = [committed, rejected].map((entry) =>
  Schema.decodeUnknownSync(OpLogEntry)(entry),
);

// The same two entries with who acted: the Owner's own write, and a Token's
// refused attempt whose name the row kept.
export const actedCommitted = { ...committed, actor_kind: "owner" };
export const actedRejected = {
  ...rejected,
  actor: "0123456789abcdef0123456789abcdef",
  actor_kind: "token",
  actor_label: "ci",
};
export const actedHistory = [actedCommitted, actedRejected].map((entry) =>
  Schema.decodeUnknownSync(ActedOpLogEntry)(entry),
);

export const sessionWire = {
  id: "session-id",
  kind: "session",
  name: null,
  profile: null,
  scope: "read-write",
  created_at: instant,
  expires_at: instant,
  revoked_at: null,
  credential: "fixture-session",
} as const;
export const session = Schema.decodeUnknownSync(IssuedCredential)(sessionWire);

export const tokenWire = {
  id: "token-id",
  kind: "token",
  name: "Automation",
  profile: "work",
  scope: "read-only",
  created_at: instant,
  expires_at: instant,
  revoked_at: null,
} as const;
export const token = Schema.decodeUnknownSync(CredentialInfo)(tokenWire);

export const snapshot = Schema.decodeUnknownSync(SnapshotManifest)({
  id: "11111111-2222-4333-8444-555555555555",
  created_at: instant,
  schema_version: 9,
  seq: 7,
  size: 4096,
  reason: "fixture snapshot",
  sha256: "a".repeat(64),
  path: "/fixture/snapshots/11111111-2222-4333-8444-555555555555.sqlite",
  task_counts: [{ profile: "work", name: "Work", count: 2 }],
});

/** A small Diagnostics snapshot, with the five sections a reader checks first. */
export const diagnostics = Schema.decodeUnknownSync(DiagnosticsSnapshot)({
  generated_at: instant,
  poll_interval_ms: 1000,
  runtime: {
    version: "contract-fixture",
    started_at: instant,
    uptime_seconds: 12,
    memory_bytes: 1_000_000,
  },
  profiles: [{ id: "work", name: "Work" }],
  deleted_profiles: [],
  storage: {
    database_bytes: 4096,
    wal_bytes: 0,
    snapshot_bytes: 4096,
    external_id_tasks: 0,
    attachments: 0,
    attachment_store_bytes: 0,
    last_snapshot: null,
    restore_generation: "fixture-generation",
    journal_pending: false,
    tables: [{ name: "tasks", count: 2 }],
    entities: [
      {
        profile: "work",
        tasks: 2,
        projects: 0,
        tags: 0,
        series: 0,
        occurrences: 0,
      },
    ],
  },
  operations: {
    total: 2,
    committed: 2,
    rejected: 0,
    window_seconds: 60,
    per_second: 0,
    samples: [0, 0],
    recent: [],
  },
  clients: [],
  credentials: [],
  errors: [],
  latency: { window_seconds: 300, capacity: 2048, routes: [], samples: [] },
  scheduler: {
    next_wake_at: null,
    pending_reminders: 0,
    last_reminder_fired: null,
  },
  omitted: {},
});

const recordingAdmission = {
  schema_version: 1,
  policy: "whole_batch",
  refused_batches: 0,
  unadmitted_events: 0,
  incomplete: false,
} as const;

const recordingStatus = {
  bytes: 0,
  queued_bytes: 0,
  batches: 0,
  loss: {
    dropped_batches: 0,
    dropped_events: 0,
    expired_events: 0,
    capacity_events: 0,
    storage_failures: 0,
    duplicate_batches: 0,
    admission_bytes: 0,
  },
  admission_bytes: 0,
} as const;

const recordedRun = {
  run_id: "11111111-1111-4111-8111-111111111111",
  app: "cli",
  build_id: "contract-fixture".replace("contract-fixture", "deadbeef"),
  contract_id: "unknown",
  engine: {
    version: "1.0.0",
    sourceId: `2026-11-21 09:19:48 ${"a".repeat(64)}`,
  },
  admission: recordingAdmission,
} as const;

export const recordingReceipt = Schema.decodeUnknownSync(RecordingReceipt)({
  generated_at: instant,
  accepted: true,
  durability: "stored",
  duplicate: false,
  dry_run: false,
  events: 1,
  admission: recordingAdmission,
  status: recordingStatus,
});

export const recordingRunList = Schema.decodeUnknownSync(RecordingRunList)({
  generated_at: instant,
  runs: [{ run: recordedRun, events: 0, bytes: 0, batches: 0 }],
  next_cursor: null,
  status: recordingStatus,
});

export const recordingShow = Schema.decodeUnknownSync(RecordingShow)({
  generated_at: instant,
  run: recordedRun,
  summary: [],
  omitted_groups: 0,
  clock_discontinuities: 0,
  sequence_gaps: 0,
  recovery_uncertain: false,
  unattributed_lost_starts: 0,
  status: recordingStatus,
});

export const recordingExport = Schema.decodeUnknownSync(RecordingExport)({
  generated_at: instant,
  batches: [],
  next_cursor: null,
  status: recordingStatus,
});

export const recordingCompare = Schema.decodeUnknownSync(RecordingCompare)({
  generated_at: instant,
  before: recordingShow,
  after: recordingShow,
  comparable: true,
});

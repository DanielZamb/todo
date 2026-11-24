import {
  ActedOpLogEntry,
  CredentialInfo,
  IssuedCredential,
  OpLogEntry,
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

import { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { TaskId } from "@todo/domain";
import { createScratchDirectory } from "../../../../scripts/scratch-directory.ts";

export const SAMPLE_PNG = Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1,
]);
export const SAMPLE_JPEG = Buffer.from([
  255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1,
]);
export const SAMPLE_GIF = Buffer.from(
  "GIF89a\x01\x00\x01\x00\x80\x00\x00",
  "latin1",
);
export const SAMPLE_WEBP = Buffer.from(
  "RIFF\x10\x00\x00\x00WEBPVP8 ",
  "latin1",
);

const hex = (value: string) => Buffer.from(value, "utf8").toString("hex");
const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export const ownerPassphrase = "correct-horse-battery-staple";
let cachedOwnerHash: string | undefined;
export function getTestOwnerHash() {
  cachedOwnerHash ??= Bun.password.hashSync(ownerPassphrase, {
    algorithm: "argon2id",
    memoryCost: 65536,
    timeCost: 3,
  });
  return cachedOwnerHash;
}

const c15DdlSql = `
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE profile_deletions (
    profile TEXT PRIMARY KEY REFERENCES profiles(id),
    deleted_at TEXT NOT NULL
  );

  CREATE TABLE op_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    actor TEXT NOT NULL,
    profile TEXT REFERENCES profiles(id),
    entity_version INTEGER NOT NULL,
    event TEXT NOT NULL CHECK(json_valid(event)),
    from_version INTEGER,
    to_version INTEGER,
    outcome TEXT NOT NULL CHECK(outcome IN ('committed', 'rejected')),
    reason TEXT,
    CHECK ((outcome = 'committed' AND reason IS NULL) OR
           (outcome = 'rejected' AND length(reason) > 0))
  );
  CREATE INDEX op_log_profile_seq ON op_log(profile, seq);

  CREATE TABLE snapshots (
    seq INTEGER PRIMARY KEY REFERENCES op_log(seq),
    entity_version INTEGER NOT NULL CHECK(entity_version = 1),
    payload TEXT NOT NULL CHECK(json_valid(payload))
  );

  CREATE TABLE owner (
    singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
    passphrase_hash TEXT NOT NULL
  );

  CREATE TABLE credentials (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK(kind IN ('session', 'token')),
    secret_hash TEXT NOT NULL UNIQUE,
    name TEXT UNIQUE,
    profile TEXT REFERENCES profiles(id),
    scope TEXT NOT NULL CHECK(scope IN ('read-only', 'read-write')),
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    CHECK(kind = 'token' OR (name IS NULL AND profile IS NULL AND scope = 'read-write')),
    CHECK(kind = 'session' OR length(name) > 0)
  );

  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(profile_id, name)
  );

  CREATE TABLE tags (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    name TEXT NOT NULL,
    UNIQUE(profile_id, name)
  );

  CREATE TABLE tasks (
    id TEXT NOT NULL,
    payload TEXT NOT NULL CHECK(json_valid(payload) AND id = json_extract(payload, '$.id')),
    profile_id TEXT GENERATED ALWAYS AS (json_extract(payload, '$.profile_id')) STORED,
    entity_version INTEGER GENERATED ALWAYS AS (json_extract(payload, '$.entity_version')) STORED,
    row_version INTEGER GENERATED ALWAYS AS (json_extract(payload, '$.row_version')) STORED,
    title TEXT GENERATED ALWAYS AS (json_extract(payload, '$.title')) STORED,
    description TEXT GENERATED ALWAYS AS (json_extract(payload, '$.description')) STORED,
    status TEXT GENERATED ALWAYS AS (json_extract(payload, '$.status')) STORED,
    project_id TEXT GENERATED ALWAYS AS (json_extract(payload, '$.project_id')) STORED,
    priority TEXT GENERATED ALWAYS AS (json_extract(payload, '$.priority')) STORED,
    scheduled_at TEXT GENERATED ALWAYS AS (json_extract(payload, '$.scheduled_at')) STORED,
    due_at TEXT GENERATED ALWAYS AS (json_extract(payload, '$.due_at')) STORED,
    energy INTEGER GENERATED ALWAYS AS (json_extract(payload, '$.energy')) STORED,
    estimate_min INTEGER GENERATED ALWAYS AS (json_extract(payload, '$.estimate_min')) STORED,
    source TEXT GENERATED ALWAYS AS (json_extract(payload, '$.source')) STORED,
    occurrence TEXT GENERATED ALWAYS AS (json_extract(payload, '$.occurrence')) STORED,
    created_at TEXT GENERATED ALWAYS AS (json_extract(payload, '$.created_at')) STORED,
    updated_at TEXT GENERATED ALWAYS AS (json_extract(payload, '$.updated_at')) STORED,
    completed_at TEXT GENERATED ALWAYS AS (json_extract(payload, '$.completed_at')) STORED,
    deleted_at TEXT GENERATED ALWAYS AS (json_extract(payload, '$.deleted_at')) STORED,
    external_id TEXT GENERATED ALWAYS AS (json_extract(payload, '$.external_id')) VIRTUAL,
    PRIMARY KEY(id),
    FOREIGN KEY(profile_id) REFERENCES profiles(id),
    FOREIGN KEY(project_id) REFERENCES projects(id)
  );

  CREATE TABLE task_tags (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL REFERENCES tags(id),
    PRIMARY KEY(task_id, tag_id)
  );

  CREATE TABLE series (
    id TEXT PRIMARY KEY,
    payload TEXT NOT NULL CHECK(json_valid(payload))
  );

  CREATE TABLE task_versions (id TEXT PRIMARY KEY, version INTEGER NOT NULL);
  CREATE TABLE series_versions (id TEXT PRIMARY KEY, version INTEGER NOT NULL);
  CREATE UNIQUE INDEX tasks_profile_external_id ON tasks(profile_id, external_id) WHERE external_id IS NOT NULL;
  CREATE INDEX tasks_profile_status ON tasks(profile_id, status);
  CREATE INDEX tasks_profile_due ON tasks(profile_id, due_at);

  CREATE UNIQUE INDEX tasks_profile_id_id ON tasks(profile_id, id);
  CREATE TABLE task_dependencies (
    profile_id TEXT NOT NULL,
    dependent_id TEXT NOT NULL,
    blocker_id TEXT NOT NULL,
    PRIMARY KEY (profile_id, dependent_id, blocker_id),
    CHECK (dependent_id <> blocker_id),
    FOREIGN KEY (profile_id, dependent_id) REFERENCES tasks(profile_id, id),
    FOREIGN KEY (profile_id, blocker_id) REFERENCES tasks(profile_id, id)
  ) WITHOUT ROWID;
  CREATE INDEX task_dependencies_blocker
    ON task_dependencies(profile_id, blocker_id, dependent_id);

  CREATE TABLE attachment_cleanup (
    profile_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    PRIMARY KEY(profile_id, task_id)
  );

  PRAGMA user_version = 7;
`;

function c15Task(overrides: Record<string, unknown>) {
  return {
    id: "t-default",
    profile_id: "p1",
    entity_version: 1,
    row_version: 1,
    title: "Task",
    description: null,
    status: "open",
    project_id: null,
    priority: "P3",
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "cli",
    tags: [],
    occurrence: null,
    created_at: "2026-10-01T08:00:00Z",
    updated_at: "2026-10-01T08:00:00Z",
    completed_at: null,
    deleted_at: null,
    ...overrides,
  };
}

export interface C15Fixture {
  readonly scratchRoot: string;
  readonly sourceDir: string;
  readonly sourceDbPath: string;
  readonly sourceAttachmentsDir: string;
  readonly sourceSnapshotsDir: string;
  readonly targetDir: string;
  readonly targetDbPath: string;
  readonly targetAttachmentsDir: string;
  readonly activeTokenSecret: string;
  readonly omittedSessionSecret: string;
  readonly legacySnapId: string;
  readonly orphanedFilePath: string;
  readonly purgedImageFilePath: string;
  readonly cleanup: () => void;
}

export function createRichC15Fixture(
  options: {
    readonly leaveUncheckpointedWal?: boolean;
    readonly extraUnredactedInPurgedJson?: boolean;
  } = {},
): C15Fixture {
  const scratch = createScratchDirectory("m74-c15-");
  const sourceDir = join(scratch.path, "c15-home");
  const sourceDbPath = join(sourceDir, "todo.db");
  const sourceAttachmentsDir = join(sourceDir, "attachments");
  const sourceSnapshotsDir = join(sourceDir, "snapshots");
  const targetDir = join(scratch.path, "rewrite-home");
  const targetDbPath = join(targetDir, "todo.db");
  const targetAttachmentsDir = join(targetDir, "attachments");

  mkdirSync(sourceDir, { mode: 0o700 });
  mkdirSync(sourceAttachmentsDir, { mode: 0o700 });
  mkdirSync(sourceSnapshotsDir, { mode: 0o700 });

  const writeManaged = (
    profile: string,
    task: string,
    attId: string,
    ext: string,
    bytes: Buffer,
  ) => {
    const dir = join(sourceAttachmentsDir, hex(profile), hex(task));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const full = join(dir, `${hex(attId)}.${ext}`);
    writeFileSync(full, bytes, { mode: 0o600 });
    return full;
  };

  const pngPath = writeManaged("p1", "t1", "att-png", "png", SAMPLE_PNG);
  const jpgPath = writeManaged("p1", "t1", "att-jpg", "jpg", SAMPLE_JPEG);
  const gifPath = writeManaged("p1", "t_moved", "att-gif", "gif", SAMPLE_GIF);
  const webpDetachedPath = writeManaged(
    "p1",
    "t1",
    "att-webp-old",
    "webp",
    SAMPLE_WEBP,
  );
  const purgedImageFilePath = writeManaged(
    "p1",
    "t_purged",
    "att-purged",
    "png",
    SAMPLE_PNG,
  );
  const orphanedFilePath = writeManaged(
    "p1",
    "t_orphan",
    "att-orphan",
    "png",
    SAMPLE_PNG,
  );

  const db = new Database(sourceDbPath, {
    create: true,
    readwrite: true,
    strict: true,
  });
  db.exec(c15DdlSql);

  const activeTokenSecret = `tok_${"a".repeat(64)}`;
  const revokedTokenSecret = `tok_${"b".repeat(64)}`;
  const deletedProfileTokenSecret = `tok_${"c".repeat(64)}`;
  const omittedSessionSecret = `ses_${"d".repeat(64)}`;
  const p3 = "p3-deleted";

  const proj1 = {
    id: "proj-1",
    profile_id: "p1",
    name: "Core",
    created_at: "2026-10-01T08:00:00Z",
    updated_at: "2026-10-01T09:00:00Z",
  };
  const proj2 = {
    id: "proj-2",
    profile_id: "p2",
    name: "Inbox",
    created_at: "2026-10-02T08:00:00Z",
    updated_at: "2026-10-02T08:00:00Z",
  };
  const tag1 = { id: "tag-1", profile_id: "p1", name: "urgent" };
  const tag2 = { id: "tag-2", profile_id: "p1", name: "ops" };

  // Profiles (live + deleted)
  const insProfile = db.prepare("INSERT INTO profiles VALUES (?, ?, ?, ?)");
  insProfile.run("p1", "Work", "2026-10-01T08:00:00Z", "2026-10-01T08:00:00Z");
  insProfile.run(
    "p2",
    "Personal",
    "2026-10-01T08:00:00Z",
    "2026-10-01T08:00:00Z",
  );
  insProfile.run(
    p3,
    "TempProfile",
    "2026-10-01T08:00:00Z",
    "2026-10-01T08:00:00Z",
  );
  insProfile.finalize();

  db.prepare("INSERT INTO profile_deletions VALUES (?, ?)").run(
    p3,
    "2026-10-10T10:00:00Z",
  );

  // Owner + Tokens + Sessions
  db.prepare("INSERT INTO owner VALUES (1, ?)").run(getTestOwnerHash());
  const insCred = db.prepare(
    "INSERT INTO credentials VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  insCred.run(
    "cred-tok-1",
    "token",
    sha256(activeTokenSecret),
    "ci-runner",
    "p1",
    "read-write",
    "2026-10-01T08:00:00Z",
    "2099-01-01T00:00:00Z",
    null,
  );
  insCred.run(
    "cred-tok-revoked",
    "token",
    sha256(revokedTokenSecret),
    "old-script",
    null,
    "read-only",
    "2026-10-01T08:00:00Z",
    "2099-01-01T00:00:00Z",
    "2026-10-03T08:00:00Z",
  );
  insCred.run(
    "cred-tok-p3",
    "token",
    sha256(deletedProfileTokenSecret),
    "p3-token",
    p3,
    "read-write",
    "2026-10-01T08:00:00Z",
    "2099-01-01T00:00:00Z",
    "2026-10-10T10:00:00Z",
  );
  insCred.run(
    "cred-ses-1",
    "session",
    sha256(omittedSessionSecret),
    null,
    null,
    "read-write",
    "2026-10-01T08:00:00Z",
    "2099-01-01T00:00:00Z",
    null,
  );
  insCred.finalize();

  // Task snapshots across op_log history
  const t1_v1 = c15Task({
    id: "t1",
    profile_id: "p1",
    row_version: 1,
    title: "Migrate store",
    description: "Ensure zero data loss",
    project_id: "proj-1",
    tags: ["tag-1"],
    priority: "P1",
    external_id: "ext-1",
    scheduled_at: { kind: "date", date: "2026-10-05" },
    source: "cli",
  });
  const legacySeriesT1 = {
    id: "legacy-series:t1",
    profile_id: "p1",
    entity_version: 1,
    row_version: 1,
    recurrence: {
      dtstart: { kind: "date", date: "2026-10-05" },
      rrule: "FREQ=DAILY",
      exdate: [],
    },
    task: {
      title: t1_v1.title,
      description: t1_v1.description,
      project_id: t1_v1.project_id,
      priority: t1_v1.priority,
      scheduled_at: t1_v1.scheduled_at,
      due_at: t1_v1.due_at,
      energy: t1_v1.energy,
      estimate_min: t1_v1.estimate_min,
      source: t1_v1.source,
      tags: t1_v1.tags,
    },
    created_at: "2026-10-01T08:00:00Z",
    updated_at: "2026-10-01T08:00:00Z",
    deleted_at: null,
  };
  const t1_v2 = c15Task({
    ...t1_v1,
    row_version: 2,
    title: "Migrate store v2",
    tags: ["tag-1", "tag-2"],
    due_at: {
      kind: "instant",
      utc: "2026-10-06T12:00:00.000Z",
      time_zone: "UTC",
    },
    updated_at: "2026-10-01T09:00:00Z",
  });
  const t1_v3 = c15Task({
    ...t1_v2,
    row_version: 3,
    attachments: [
      {
        id: "att-png",
        kind: "image",
        path: pngPath,
        byte_size: SAMPLE_PNG.length,
        added_at: "2026-10-01T10:00:00Z",
      },
      {
        id: "att-webp-old",
        kind: "image",
        path: webpDetachedPath,
        byte_size: SAMPLE_WEBP.length,
        added_at: "2026-10-01T10:00:00Z",
      },
    ],
    updated_at: "2026-10-01T10:00:00Z",
  });
  const t1_v4 = c15Task({
    ...t1_v3,
    row_version: 4,
    attachments: [
      {
        id: "att-png",
        kind: "image",
        path: pngPath,
        byte_size: SAMPLE_PNG.length,
        added_at: "2026-10-01T10:00:00Z",
      },
      {
        id: "att-jpg",
        kind: "image",
        path: jpgPath,
        byte_size: SAMPLE_JPEG.length,
        added_at: "2026-10-01T10:05:00Z",
      },
      {
        id: "att-link",
        kind: "link",
        url: "https://example.com/spec",
        added_at: "2026-10-01T10:05:00Z",
      },
      {
        id: "att-file",
        kind: "file",
        path: "/var/tmp/unmanaged-note.txt",
        added_at: "2026-10-01T10:05:00Z",
      },
    ],
    updated_at: "2026-10-01T10:05:00Z",
  });
  const t1_v5 = c15Task({
    ...t1_v4,
    row_version: 5,
    status: "snoozed",
    updated_at: "2026-10-01T11:00:00Z",
  });

  const t2_v1 = c15Task({
    id: "t2",
    profile_id: "p1",
    row_version: 1,
    title: "Blocked follower",
    legacy_series_detached: true,
    created_at: "2026-10-01T11:30:00Z",
    updated_at: "2026-10-01T11:30:00Z",
  });
  const t2_v2 = c15Task({
    ...t2_v1,
    row_version: 2,
    status: "cancelled",
    updated_at: "2026-10-01T12:00:00Z",
  });
  const t2_v3 = c15Task({
    ...t2_v2,
    row_version: 3,
    status: "open",
    updated_at: "2026-10-01T12:05:00Z",
  });

  const series2 = {
    id: "series-weekly",
    profile_id: "p1",
    entity_version: 1,
    row_version: 1,
    recurrence: {
      dtstart: { kind: "date", date: "2026-10-01" },
      rrule: "FREQ=WEEKLY",
      exdate: [],
    },
    task: {
      title: "Weekly review",
      description: null,
      project_id: "proj-1",
      priority: "P2",
      scheduled_at: { kind: "date", date: "2026-10-01" },
      due_at: null,
      energy: 2,
      estimate_min: 15,
      source: "cli",
      tags: ["tag-1"],
    },
    created_at: "2026-10-02T08:00:00Z",
    updated_at: "2026-10-02T08:00:00Z",
    deleted_at: null,
  };
  const occ1 = c15Task({
    id: "occ-1",
    profile_id: "p1",
    row_version: 1,
    title: "Weekly review",
    project_id: "proj-1",
    tags: ["tag-1"],
    priority: "P2",
    occurrence: { id: "o-1", series_id: "series-weekly", date: "2026-10-01" },
    scheduled_at: { kind: "date", date: "2026-10-01" },
    created_at: "2026-10-02T08:00:00Z",
    updated_at: "2026-10-02T08:00:00Z",
  });
  const occ1Done = c15Task({
    ...occ1,
    row_version: 2,
    status: "done",
    completed_at: "2026-10-02T09:00:00Z",
    updated_at: "2026-10-02T09:00:00Z",
  });
  const occ2 = c15Task({
    ...occ1,
    id: "occ-2",
    row_version: 1,
    occurrence: { id: "o-2", series_id: "series-weekly", date: "2026-10-08" },
    scheduled_at: { kind: "date", date: "2026-10-08" },
    created_at: "2026-10-02T09:00:00Z",
    updated_at: "2026-10-02T09:00:00Z",
  });

  // Soft-deleted task with incident dependency removed on delete v2 (bumping t2 version to 4!)
  const tDel_v1 = c15Task({
    id: "t_del_dep",
    profile_id: "p1",
    row_version: 1,
    title: "Temp blocker",
    created_at: "2026-10-02T10:00:00Z",
    updated_at: "2026-10-02T10:00:00Z",
  });
  const tDel_v2 = c15Task({
    ...tDel_v1,
    row_version: 2,
    deleted_at: "2026-10-02T10:05:00Z",
    updated_at: "2026-10-02T10:05:00Z",
  });
  const t2_v4 = c15Task({
    ...t2_v3,
    row_version: 4,
    updated_at: "2026-10-02T10:05:00Z",
  });

  // Moved task from p1 -> p2 with managed GIF in p1 directory segment!
  const tMoved_p1 = c15Task({
    id: "t_moved",
    profile_id: "p1",
    row_version: 1,
    title: "Move across profiles",
    attachments: [
      {
        id: "att-gif",
        kind: "image",
        path: gifPath,
        byte_size: SAMPLE_GIF.length,
        added_at: "2026-10-03T08:00:00Z",
      },
    ],
    created_at: "2026-10-03T08:00:00Z",
    updated_at: "2026-10-03T08:00:00Z",
  });
  const tMoved_p2 = c15Task({
    ...tMoved_p1,
    profile_id: "p2",
    row_version: 1,
    project_id: "proj-2",
    created_at: "2026-10-03T09:00:00Z",
    updated_at: "2026-10-03T09:00:00Z",
  });

  // Soft-deleted task inside deleted profile p3
  const tP3_v1 = c15Task({
    id: "t_p3",
    profile_id: p3,
    row_version: 1,
    title: "In temp profile",
    created_at: "2026-10-09T08:00:00Z",
    updated_at: "2026-10-09T08:00:00Z",
  });
  const tP3_v2 = c15Task({
    ...tP3_v1,
    row_version: 2,
    deleted_at: "2026-10-10T10:00:00Z",
    updated_at: "2026-10-10T10:00:00Z",
  });

  // Revertable task created & reverted (v1 & v2)
  const tRev_v1 = c15Task({
    id: "t_rev",
    profile_id: "p1",
    row_version: 1,
    title: "Before edit",
    created_at: "2026-10-04T08:00:00Z",
    updated_at: "2026-10-04T08:00:00Z",
  });
  const tRev_v2 = c15Task({
    ...tRev_v1,
    row_version: 2,
    title: "Wrong edit",
    updated_at: "2026-10-04T08:01:00Z",
  });
  const tRev_v3 = c15Task({
    ...tRev_v1,
    row_version: 3,
    updated_at: "2026-10-04T08:02:00Z",
  });
  const tRev_v4 = c15Task({
    ...tRev_v3,
    row_version: 4,
    title: "Retained after redacted revert",
    updated_at: "2026-10-04T10:10:00Z",
  });

  // Task for unredacted purged.json heal test (remains in live c15 DB if option set)
  const tHeal_v1 = c15Task({
    id: "t_heal_purge",
    profile_id: "p1",
    row_version: 1,
    title: "Should be purged by journal",
    deleted_at: null,
    created_at: "2026-10-05T08:00:00Z",
    updated_at: "2026-10-05T08:00:00Z",
  });

  const insOp = db.prepare(
    "INSERT INTO op_log(seq, actor, profile, entity_version, event, from_version, to_version, outcome, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );

  const ops: Array<
    [
      number,
      string,
      string | null,
      number,
      Record<string, unknown>,
      number | null,
      number | null,
      "committed" | "rejected",
      string | null,
    ]
  > = [
    [
      1,
      "owner",
      null,
      1,
      {
        kind: "AuthChanged",
        entity_version: 1,
        occurred_at: "2026-10-01T08:00:00Z",
        action: "setupOwner",
        credential_id: null,
      },
      null,
      null,
      "committed",
      null,
    ],
    [
      2,
      "anonymous",
      null,
      1,
      {
        kind: "AuthAttemptRejected",
        entity_version: 1,
        occurred_at: "2026-10-01T08:01:00Z",
        action: "signIn",
        code: "auth",
        detail: "invalid_passphrase",
      },
      null,
      null,
      "rejected",
      "auth",
    ],
    [
      3,
      "owner",
      null,
      1,
      {
        kind: "AuthChanged",
        entity_version: 1,
        occurred_at: "2026-10-01T08:02:00Z",
        action: "signIn",
        credential_id: "cred-ses-1",
      },
      null,
      null,
      "committed",
      null,
    ],
    [
      4,
      "migration:0002",
      "p1",
      1,
      {
        kind: "TaskCreated",
        entity_version: 1,
        occurred_at: t1_v1.created_at,
        task: t1_v1,
        series: legacySeriesT1,
        project: proj1,
        tags: [tag1],
      },
      null,
      1,
      "committed",
      null,
    ],
    [
      5,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "TaskEdited",
        entity_version: 1,
        occurred_at: t1_v2.updated_at,
        before: t1_v1,
        after: t1_v2,
        series_before: legacySeriesT1,
        series_after: legacySeriesT1,
        project_before: proj1,
        project_after: proj1,
        tags_before: [tag1],
        tags_after: [tag1, tag2],
      },
      1,
      2,
      "committed",
      null,
    ],
    [
      6,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "AttachmentAdded",
        entity_version: 1,
        occurred_at: t1_v3.updated_at,
        before: t1_v2,
        after: t1_v3,
      },
      2,
      3,
      "committed",
      null,
    ],
    [
      7,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "AttachmentRemoved",
        entity_version: 1,
        occurred_at: t1_v4.updated_at,
        before: t1_v3,
        after: t1_v4,
      },
      3,
      4,
      "committed",
      null,
    ],
    [
      8,
      "cred-tok-1",
      "p1",
      2,
      {
        kind: "TaskCreated",
        entity_version: 2,
        occurred_at: t2_v1.created_at,
        task: t2_v1,
        series: null,
        project: null,
        tags: [],
        dependencies: {
          added: [{ profile_id: "p1", dependent_id: "t2", blocker_id: "t1" }],
          removed: [],
          versions: [],
        },
      },
      null,
      1,
      "committed",
      null,
    ],
    [
      9,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "TaskEdited",
        entity_version: 1,
        occurred_at: t1_v5.updated_at,
        before: t1_v4,
        after: t1_v5,
        series_before: legacySeriesT1,
        series_after: legacySeriesT1,
        project_before: proj1,
        project_after: proj1,
        tags_before: [tag1, tag2],
        tags_after: [tag1, tag2],
      },
      4,
      5,
      "committed",
      null,
    ],
    [
      10,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "TaskCancelled",
        entity_version: 1,
        occurred_at: t2_v2.updated_at,
        before: t2_v1,
        after: t2_v2,
        next_occurrences: [],
      },
      1,
      2,
      "committed",
      null,
    ],
    [
      11,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "TaskReopened",
        entity_version: 1,
        occurred_at: t2_v3.updated_at,
        before: t2_v2,
        after: t2_v3,
      },
      2,
      3,
      "committed",
      null,
    ],
    [
      12,
      "scheduler",
      "p1",
      1,
      {
        kind: "ReminderFired",
        entity_version: 1,
        occurred_at: "2026-10-06T12:00:00Z",
        task_id: "t1",
        due_at: "2026-10-06T12:00:00.000Z",
        task_version: 5,
        title: t1_v5.title,
      },
      null,
      null,
      "committed",
      null,
    ],
    [
      13,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "TaskCreated",
        entity_version: 1,
        occurred_at: occ1.created_at,
        task: occ1,
        series: series2,
        project: proj1,
        tags: [tag1],
      },
      null,
      1,
      "committed",
      null,
    ],
    [
      14,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "TaskCompleted",
        entity_version: 1,
        occurred_at: occ1Done.updated_at,
        before: occ1,
        after: occ1Done,
        next_occurrences: [occ2],
      },
      1,
      2,
      "committed",
      null,
    ],
    [
      15,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "TaskCreated",
        entity_version: 1,
        occurred_at: tDel_v1.created_at,
        task: tDel_v1,
        series: null,
        project: null,
        tags: [],
      },
      null,
      1,
      "committed",
      null,
    ],
    [
      16,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "DependencyAdded",
        entity_version: 1,
        occurred_at: "2026-10-02T10:01:00Z",
        dependent_id: "t2",
        blocker_id: "t_del_dep",
        from_version: 3,
        to_version: 4,
      },
      3,
      4,
      "committed",
      null,
    ],
    [
      17,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "DependencyRemoved",
        entity_version: 1,
        occurred_at: "2026-10-02T10:02:00Z",
        dependent_id: "t2",
        blocker_id: "t_del_dep",
        from_version: 4,
        to_version: 4,
      },
      4,
      4,
      "committed",
      null,
    ],
    [
      18,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "DependencyAdded",
        entity_version: 1,
        occurred_at: "2026-10-02T10:03:00Z",
        dependent_id: "t2",
        blocker_id: "t_del_dep",
        from_version: 4,
        to_version: 4,
      },
      4,
      4,
      "committed",
      null,
    ],
    // Intentional seq gap (19 -> 20)
    [
      20,
      "cred-tok-1",
      "p1",
      2,
      {
        kind: "TaskDeleted",
        entity_version: 2,
        occurred_at: tDel_v2.updated_at,
        before: tDel_v1,
        after: tDel_v2,
        dependencies: {
          added: [],
          removed: [
            { profile_id: "p1", dependent_id: "t2", blocker_id: "t_del_dep" },
          ],
          versions: [
            {
              id: "t2",
              from_version: 4,
              to_version: 4,
              updated_at: tDel_v2.updated_at,
            },
          ],
        },
      },
      1,
      2,
      "committed",
      null,
    ],
    [
      21,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "TaskCreated",
        entity_version: 1,
        occurred_at: tMoved_p1.created_at,
        task: tMoved_p1,
        series: null,
        project: null,
        tags: [],
      },
      null,
      1,
      "committed",
      null,
    ],
    // Contiguous TaskMovedOut (seq=22) + TaskMovedIn (seq=23)
    [
      22,
      "cred-tok-1",
      "p1",
      2,
      {
        kind: "TaskMovedOut",
        entity_version: 2,
        occurred_at: tMoved_p2.created_at,
        move_id: "move-1",
        original_seq: 21,
        task: tMoved_p1,
        dependencies: { added: [], removed: [], versions: [] },
      },
      1,
      null,
      "committed",
      null,
    ],
    [
      23,
      "cred-tok-1",
      "p2",
      1,
      {
        kind: "TaskMovedIn",
        entity_version: 1,
        occurred_at: tMoved_p2.created_at,
        move_id: "move-1",
        original_seq: 21,
        task: tMoved_p2,
        project: proj2,
        tags: [],
      },
      null,
      1,
      "committed",
      null,
    ],
    [
      24,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "TaskCreated",
        entity_version: 1,
        occurred_at: tRev_v1.created_at,
        task: tRev_v1,
        series: null,
        project: null,
        tags: [],
      },
      null,
      1,
      "committed",
      null,
    ],
    [
      25,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "TaskEdited",
        entity_version: 1,
        occurred_at: tRev_v2.updated_at,
        before: tRev_v1,
        after: tRev_v2,
        series_before: null,
        series_after: null,
        project_before: null,
        project_after: null,
        tags_before: [],
        tags_after: [],
      },
      1,
      2,
      "committed",
      null,
    ],
    [
      26,
      "cred-tok-1",
      "p1",
      2,
      {
        kind: "TaskReverted",
        entity_version: 2,
        occurred_at: tRev_v3.updated_at,
        original_seq: 25,
        tasks: [{ before: tRev_v2, after: tRev_v3 }],
        series: [],
        dependencies: { added: [], removed: [], versions: [] },
      },
      2,
      3,
      "committed",
      null,
    ],
    // Legacy TaskAttemptRejected with c15 DependencyAdvice text & witness lacking exit_code/exit_meaning
    [
      27,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "TaskAttemptRejected",
        entity_version: 1,
        occurred_at: "2026-10-04T09:00:00Z",
        attempted_kind: "DependencyAdded",
        task_id: "t1",
        violations: [
          {
            field: "event",
            received: { dependent_id: "t1", blocker_id: "t2" },
            code: "dependency_cycle",
          },
        ],
        details: {
          truncated: false,
          total: 120,
          witness: {
            generated_at: "2026-10-04T09:00:00Z",
            message:
              "This Task depends on 14 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer split under a few more parent Tasks.",
            code: "too_many_dependencies",
            details: { dependent_id: "t1", count: 14, limit: 13 },
          },
        },
      },
      5,
      null,
      "rejected",
      "too_many_dependencies",
    ],
    // TaskHistoryRedacted (committed, original_kind='TaskPurged') + TaskHistoryRedacted (rejected, original_kind='TaskAttemptRejected')
    [
      28,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "TaskHistoryRedacted",
        entity_version: 1,
        occurred_at: "2026-10-04T10:00:00Z",
        original_kind: "TaskAttemptRejected",
        attempted_kind: "TaskEdited",
        task_ids: ["t_purged"],
        replay: {
          dependencies: { added: [], removed: [], versions: [] },
          tasks: [],
          series: [],
          projects: [],
          tags: [],
          versions: [],
          series_versions: [],
        },
      },
      null,
      null,
      "rejected",
      "conflict",
    ],
    [
      29,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "TaskHistoryRedacted",
        entity_version: 1,
        occurred_at: "2026-10-04T10:05:00Z",
        original_kind: "TaskPurged",
        attempted_kind: null,
        task_ids: ["t_purged"],
        replay: {
          dependencies: {
            added: [
              { profile_id: "p1", dependent_id: "t2", blocker_id: "t_purged" },
            ],
            removed: [],
            versions: [
              {
                id: "t_purged",
                from_version: 1,
                to_version: 2,
                updated_at: "2026-10-04T10:05:00Z",
              },
            ],
          },
          tasks: [],
          series: [],
          projects: [],
          tags: [],
          versions: [{ id: "t_purged", version: 2 }],
          series_versions: [],
        },
      },
      2,
      null,
      "committed",
      null,
    ],
    [
      30,
      "cred-tok-1",
      "p1",
      1,
      {
        kind: "TaskHistoryRedacted",
        entity_version: 1,
        occurred_at: "2026-10-04T10:10:00Z",
        original_kind: "TaskReverted",
        attempted_kind: null,
        task_ids: ["t_purged"],
        replay: {
          dependencies: { added: [], removed: [], versions: [] },
          tasks: [{ before: tRev_v3, after: tRev_v4 }],
          series: [],
          projects: [],
          tags: [],
          versions: [],
          series_versions: [],
        },
      },
      null,
      null,
      "committed",
      null,
    ],
    [
      31,
      "snapshot-restore",
      null,
      1,
      {
        kind: "DatabaseRestored",
        entity_version: 1,
        occurred_at: "2026-10-04T11:00:00Z",
        generation: "gen-c15-restored",
        snapshot_id: "11111111-1111-4111-8111-111111111111",
      },
      null,
      null,
      "committed",
      null,
    ],
    // Profile p3 lifecycle + ProfileDeletionRejected + ProfileDeleted
    [
      32,
      "owner",
      p3,
      1,
      {
        kind: "TaskCreated",
        entity_version: 1,
        occurred_at: tP3_v1.created_at,
        task: tP3_v1,
        series: null,
        project: null,
        tags: [],
      },
      null,
      1,
      "committed",
      null,
    ],
    [
      33,
      "owner",
      p3,
      1,
      {
        kind: "ProfileDeletionRejected",
        entity_version: 1,
        occurred_at: "2026-10-10T09:55:00Z",
        code: "profile_not_empty",
        visible_task_count: 1,
      },
      null,
      null,
      "rejected",
      "profile_not_empty",
    ],
    [
      34,
      "owner",
      p3,
      1,
      {
        kind: "TaskDeleted",
        entity_version: 1,
        occurred_at: tP3_v2.deleted_at,
        before: tP3_v1,
        after: tP3_v2,
      },
      1,
      2,
      "committed",
      null,
    ],
    [
      35,
      "owner",
      p3,
      1,
      {
        kind: "ProfileDeleted",
        entity_version: 1,
        occurred_at: "2026-10-10T10:00:00Z",
        profile: {
          id: p3,
          name: "TempProfile",
          created_at: "2026-10-01T08:00:00Z",
          updated_at: "2026-10-01T08:00:00Z",
        },
        access_token_ids: ["cred-tok-p3"],
      },
      null,
      null,
      "committed",
      null,
    ],
  ];

  for (const row of ops) {
    insOp.run(
      row[0],
      row[1],
      row[2],
      row[3],
      JSON.stringify(row[4]),
      row[5],
      row[6],
      row[7],
      row[8],
    );
  }
  insOp.finalize();

  // Populate c15 projection tables matching exact replayed state above
  const insProj = db.prepare("INSERT INTO projects VALUES (?, ?, ?, ?, ?)");
  insProj.run(
    proj1.id,
    proj1.profile_id,
    proj1.name,
    proj1.created_at,
    proj1.updated_at,
  );
  insProj.run(
    proj2.id,
    proj2.profile_id,
    proj2.name,
    proj2.created_at,
    proj2.updated_at,
  );
  insProj.finalize();

  const insTag = db.prepare("INSERT INTO tags VALUES (?, ?, ?)");
  insTag.run(tag1.id, tag1.profile_id, tag1.name);
  insTag.run(tag2.id, tag2.profile_id, tag2.name);
  insTag.finalize();

  const insSeries = db.prepare("INSERT INTO series VALUES (?, ?)");
  insSeries.run(legacySeriesT1.id, JSON.stringify(legacySeriesT1));
  insSeries.run(series2.id, JSON.stringify(series2));
  insSeries.finalize();
  db.prepare("INSERT INTO series_versions VALUES (?, ?)").run(
    legacySeriesT1.id,
    1,
  );
  db.prepare("INSERT INTO series_versions VALUES (?, ?)").run(series2.id, 1);

  const finalTasks = [
    t1_v5,
    t2_v4,
    occ1Done,
    occ2,
    tDel_v2,
    tMoved_p2,
    tRev_v4,
    tP3_v2,
  ];
  const insTask = db.prepare("INSERT INTO tasks(id, payload) VALUES (?, ?)");
  const insTaskTag = db.prepare("INSERT INTO task_tags VALUES (?, ?)");
  const insTaskVer = db.prepare("INSERT INTO task_versions VALUES (?, ?)");
  for (const t of finalTasks) {
    insTask.run(t.id, JSON.stringify(t));
    for (const tagId of t.tags) insTaskTag.run(t.id, tagId);
    insTaskVer.run(t.id, t.row_version);
  }
  insTask.finalize();
  insTaskTag.finalize();
  insTaskVer.finalize();

  db.prepare("INSERT INTO task_dependencies VALUES (?, ?, ?)").run(
    "p1",
    "t2",
    "t1",
  );
  db.prepare("INSERT INTO attachment_cleanup VALUES (?, ?)").run(
    "p1",
    "t_purged",
  );

  // Also include a raw c15 in-DB snapshot row & a raw c15 on-disk snapshot (application_id = 0)
  db.prepare("INSERT INTO snapshots VALUES (?, 1, ?)").run(
    30,
    JSON.stringify({
      tasks: finalTasks,
      series: [legacySeriesT1, series2],
      projects: [proj1, proj2],
      tags: [tag1, tag2],
      versions: [],
      series_versions: [],
    }),
  );
  const legacySnapId = randomUUID();
  const legacySnapPath = join(sourceSnapshotsDir, `${legacySnapId}.sqlite`);
  const legacySnapDb = new Database(legacySnapPath, {
    create: true,
    readwrite: true,
  });
  legacySnapDb.exec("PRAGMA user_version = 7;");
  legacySnapDb.close(true);
  chmodSync(legacySnapPath, 0o600);
  writeFileSync(
    join(sourceSnapshotsDir, `${legacySnapId}.json`),
    JSON.stringify({
      id: legacySnapId,
      created_at: "2026-10-05T00:00:00Z",
      schema_version: 7,
      seq: 30,
      size: 4096,
      reason: "daily",
      sha256: "0".repeat(64),
      path: legacySnapPath,
      task_counts: [],
    }),
    { mode: 0o600 },
  );

  // Write purged.json (and optionally extra unredacted task requiring journal heal!)
  const purgedList: TaskId[] = ["t_purged" as TaskId];
  if (options.extraUnredactedInPurgedJson) {
    db.prepare(
      "INSERT INTO op_log(seq, actor, profile, entity_version, event, from_version, to_version, outcome, reason) VALUES (36, 'cred-tok-1', 'p1', 1, ?, NULL, 1, 'committed', NULL)",
    ).run(
      JSON.stringify({
        kind: "TaskCreated",
        entity_version: 1,
        occurred_at: tHeal_v1.created_at,
        task: tHeal_v1,
        series: null,
        project: null,
        tags: [],
      }),
    );
    db.prepare("INSERT INTO tasks(id, payload) VALUES (?, ?)").run(
      tHeal_v1.id,
      JSON.stringify(tHeal_v1),
    );
    db.prepare("INSERT INTO task_versions VALUES (?, ?)").run(tHeal_v1.id, 1);
    purgedList.push(tHeal_v1.id as TaskId);
  }
  writeFileSync(
    join(sourceSnapshotsDir, "purged.json"),
    JSON.stringify(purgedList.sort()),
    { mode: 0o600 },
  );

  if (options.leaveUncheckpointedWal) {
    db.exec("PRAGMA wal_autocheckpoint = 0;");
    db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    const walTask = c15Task({
      id: "t_wal_only",
      profile_id: "p2",
      row_version: 1,
      title: "Uncheckpointed WAL task",
      created_at: "2026-10-11T08:00:00Z",
      updated_at: "2026-10-11T08:00:00Z",
    });
    db.exec("BEGIN IMMEDIATE");
    db.prepare(
      "INSERT INTO op_log(seq, actor, profile, entity_version, event, from_version, to_version, outcome, reason) VALUES (40, 'owner', 'p2', 1, ?, NULL, 1, 'committed', NULL)",
    ).run(
      JSON.stringify({
        kind: "TaskCreated",
        entity_version: 1,
        occurred_at: walTask.created_at,
        task: walTask,
        series: null,
        project: null,
        tags: [],
      }),
    );
    db.prepare("INSERT INTO tasks(id, payload) VALUES (?, ?)").run(
      walTask.id,
      JSON.stringify(walTask),
    );
    db.prepare("INSERT INTO task_versions VALUES (?, ?)").run(walTask.id, 1);
    db.exec("COMMIT");
    // Leave WAL uncheckpointed; close without truncating by keeping a separate connection or check -wal exists
    const walStat = lstatSync(`${sourceDbPath}-wal`, { throwIfNoEntry: false });
    if (!walStat || walStat.size === 0) {
      throw new Error("Expected non-empty -wal file for fixture");
    }
    // Closing the last connection checkpoints the WAL. Put both files back as they were, so that no handle stays open:
    // Windows cannot remove a folder while one does.
    const unfolded = readFileSync(sourceDbPath);
    const wal = readFileSync(`${sourceDbPath}-wal`);
    db.close(true);
    writeFileSync(sourceDbPath, unfolded);
    writeFileSync(`${sourceDbPath}-wal`, wal, { mode: 0o600 });
  } else {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    db.close(true);
  }
  chmodSync(sourceDbPath, 0o600);

  return {
    scratchRoot: scratch.path,
    sourceDir,
    sourceDbPath,
    sourceAttachmentsDir,
    sourceSnapshotsDir,
    targetDir,
    targetDbPath,
    targetAttachmentsDir,
    activeTokenSecret,
    omittedSessionSecret,
    legacySnapId,
    orphanedFilePath,
    purgedImageFilePath,
    cleanup() {
      scratch.remove();
    },
  };
}

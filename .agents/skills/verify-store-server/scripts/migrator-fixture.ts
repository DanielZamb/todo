import { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createScratchDirectory } from "../../../../scripts/scratch-directory.ts";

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

export interface SyntheticLegacyFixture {
  readonly scratchRoot: string;
  readonly sourceDbPath: string;
  readonly sourceAttachmentsDir: string;
  readonly targetDbPath: string;
  readonly targetAttachmentsDir: string;
  readonly ownerPassphrase: string;
  readonly activeTokenSecret: string;
  readonly omittedSessionSecret: string;
  readonly cleanup: () => void;
}

const sha256Hex = (value: string) =>
  createHash("sha256").update(value).digest("hex");

function legacyTask(id: string, title: string, occurredAt: string) {
  return {
    id,
    profile_id: "p1",
    entity_version: 1,
    row_version: 1,
    title,
    description: null,
    status: "open",
    project_id: null,
    priority: "P2",
    scheduled_at: null,
    due_at: null,
    energy: 2,
    estimate_min: null,
    source: "cli",
    tags: [] as string[],
    occurrence: null,
    created_at: occurredAt,
    updated_at: occurredAt,
    completed_at: null,
    deleted_at: null,
  };
}

export function createSyntheticLegacyFixture(): SyntheticLegacyFixture {
  const scratch = createScratchDirectory("vsrv-mig-");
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

  const ownerPassphrase = randomBytes(24).toString("base64url");
  const activeTokenSecret = `tok_${randomBytes(32).toString("hex")}`;
  const omittedSessionSecret = `ses_${randomBytes(32).toString("hex")}`;
  const ownerHash = Bun.password.hashSync(ownerPassphrase, {
    algorithm: "argon2id",
    memoryCost: 65536,
    timeCost: 3,
  });

  const db = new Database(sourceDbPath, {
    create: true,
    readwrite: true,
    strict: true,
  });

  try {
    db.exec(c15DdlSql);

    db.prepare("INSERT INTO profiles VALUES (?, ?, ?, ?)").run(
      "p1",
      "Synthetic Verify",
      "2026-10-01T08:00:00Z",
      "2026-10-01T08:00:00Z",
    );
    db.prepare("INSERT INTO owner VALUES (1, ?)").run(ownerHash);

    const insCred = db.prepare(
      "INSERT INTO credentials VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    insCred.run(
      "cred-tok-syn",
      "token",
      sha256Hex(activeTokenSecret),
      "verify-mig-tok",
      "p1",
      "read-write",
      "2026-10-01T08:00:00Z",
      "2099-01-01T00:00:00Z",
      null,
    );
    insCred.run(
      "cred-ses-syn",
      "session",
      sha256Hex(omittedSessionSecret),
      null,
      null,
      "read-write",
      "2026-10-01T08:00:00Z",
      "2099-01-01T00:00:00Z",
      null,
    );
    insCred.finalize();

    const task1 = legacyTask(
      "11111111-1111-4111-8111-111111111111",
      "Synthetic legacy task 1",
      "2026-10-01T08:05:00Z",
    );
    const task2 = legacyTask(
      "22222222-2222-4222-8222-222222222222",
      "Synthetic legacy task 2",
      "2026-10-01T08:06:00Z",
    );

    const insOp = db.prepare(
      "INSERT INTO op_log(seq, actor, profile, entity_version, event, from_version, to_version, outcome, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    insOp.run(
      1,
      "owner",
      null,
      1,
      JSON.stringify({
        kind: "AuthChanged",
        entity_version: 1,
        occurred_at: "2026-10-01T08:00:00Z",
        action: "setupOwner",
        credential_id: null,
      }),
      null,
      null,
      "committed",
      null,
    );
    insOp.run(
      2,
      "cred-tok-syn",
      "p1",
      1,
      JSON.stringify({
        kind: "TaskCreated",
        entity_version: 1,
        occurred_at: task1.created_at,
        task: task1,
        series: null,
        project: null,
        tags: [],
      }),
      null,
      1,
      "committed",
      null,
    );
    insOp.run(
      3,
      "cred-tok-syn",
      "p1",
      1,
      JSON.stringify({
        kind: "TaskCreated",
        entity_version: 1,
        occurred_at: task2.created_at,
        task: task2,
        series: null,
        project: null,
        tags: [],
      }),
      null,
      1,
      "committed",
      null,
    );
    insOp.finalize();

    const insTask = db.prepare("INSERT INTO tasks(id, payload) VALUES (?, ?)");
    const insVer = db.prepare("INSERT INTO task_versions VALUES (?, ?)");
    for (const task of [task1, task2]) {
      insTask.run(task.id, JSON.stringify(task));
      insVer.run(task.id, 1);
    }
    insTask.finalize();
    insVer.finalize();

    writeFileSync(join(sourceSnapshotsDir, "purged.json"), "[]", {
      mode: 0o600,
    });
    db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  } finally {
    db.close(true);
  }
  chmodSync(sourceDbPath, 0o600);

  return {
    scratchRoot: scratch.path,
    sourceDbPath,
    sourceAttachmentsDir,
    targetDbPath,
    targetAttachmentsDir,
    ownerPassphrase,
    activeTokenSecret,
    omittedSessionSecret,
    cleanup() {
      scratch.remove();
    },
  };
}

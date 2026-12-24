// Runs one seeded HTTP Scenario (`http-m51-catalog-views-ordinary` or `http-m55-dependencies`)
// on compiled candidate 15 and a compiled rewrite under the section 5 profile.
// usage: bun harness/scripts/m51-m55-seeded-oracle.ts <candidate bin> <rewrite bin> <build receipt> <scenario json> <evidence dir>
import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { Schema } from "effect";
import {
  type Candidate15Session,
  loadScenario,
  runOracle,
  withCandidate15Runner,
} from "../src/index.ts";
import { runGroupBytes } from "../src/process-group.ts";
import {
  type RecipeSession,
  readUserVersion,
  recipeDriver,
} from "../src/recipe-setup.ts";
import { readRewriteBuild } from "../src/rewrite/build.ts";
import { requireReleasedListener } from "../src/rewrite/process-evidence.ts";
import {
  type RewriteSession,
  type RewriteStorePrep,
  withRewriteSession,
} from "../src/rewrite/session.ts";

const M51_TS = "2026-06-01T00:00:00Z";
const M55_TS = "2026-11-20T12:00:00.000Z";
const M51_PROJECTS = [
  ["20000000-0000-4000-8000-000000000002", "work", "Queue 2"],
  ["20000000-0000-4000-8000-000000000010", "work", "Queue 10"],
  ["20000000-0000-4000-8000-000000000099", "foreign", "Foreign Queue"],
] as const;
const M51_TAGS = [
  ["f0000000-0000-4000-8000-000000000001", "work", "alpha"],
  ["b0000000-0000-4000-8000-000000000002", "work", "empty"],
  ["a0000000-0000-4000-8000-000000000003", "work", "zeta"],
  ["f0000000-0000-4000-8000-000000000099", "foreign", "foreign-tag"],
] as const;
const M55_TASKS = [
  ["10000000-0000-4000-8000-000000000001", "default", "Blocker-late", "P4", 2],
  ["20000000-0000-4000-8000-000000000002", "default", "Blocker-early", "P2", 1],
  ["30000000-0000-4000-8000-000000000003", "default", "Sink", "P1", 3],
  ["40000000-0000-4000-8000-000000000004", "default", "Isolated", "P4", null],
  ["50000000-0000-4000-8000-000000000005", "foreign", "Foreign", "P4", null],
  ["60000000-0000-4000-8000-000000000006", "default", "Hidden", "P4", null],
] as const;
const M55_HIDDEN_ID = "60000000-0000-4000-8000-000000000006";
const SEED_CRED_ID = "00000000-0000-4000-8000-000000000000";

const c15Gen = (names: string, type: string, kind = "STORED") =>
  names
    .split(" ")
    .map(
      (c) =>
        `${c} ${type} GENERATED ALWAYS AS (json_extract(payload, '$.${c}')) ${kind}`,
    )
    .join(", ");
const c15TaskCols = [
  c15Gen(
    "profile_id title description status project_id priority scheduled_at due_at source occurrence created_at updated_at completed_at deleted_at",
    "TEXT",
  ),
  c15Gen("entity_version row_version energy estimate_min", "INTEGER"),
  c15Gen("external_id", "TEXT", "VIRTUAL"),
].join(", ");

const c15V7SchemaSql = `PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
CREATE TABLE profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE profile_deletions (profile TEXT PRIMARY KEY REFERENCES profiles(id), deleted_at TEXT NOT NULL);
CREATE TABLE op_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, profile TEXT REFERENCES profiles(id), entity_version INTEGER NOT NULL, event TEXT NOT NULL CHECK(json_valid(event)), from_version INTEGER, to_version INTEGER, outcome TEXT NOT NULL CHECK(outcome IN ('committed', 'rejected')), reason TEXT, CHECK ((outcome = 'committed' AND reason IS NULL) OR (outcome = 'rejected' AND length(reason) > 0)));
CREATE INDEX op_log_profile_seq ON op_log(profile, seq);
CREATE TABLE snapshots (seq INTEGER PRIMARY KEY REFERENCES op_log(seq), entity_version INTEGER NOT NULL CHECK(entity_version = 1), payload TEXT NOT NULL CHECK(json_valid(payload)));
CREATE TABLE owner (singleton INTEGER PRIMARY KEY CHECK(singleton = 1), passphrase_hash TEXT NOT NULL);
CREATE TABLE credentials (id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('session', 'token')), secret_hash TEXT NOT NULL UNIQUE, name TEXT UNIQUE, profile TEXT REFERENCES profiles(id), scope TEXT NOT NULL CHECK(scope IN ('read-only', 'read-write')), created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT, CHECK(kind = 'token' OR (name IS NULL AND profile IS NULL AND scope = 'read-write')), CHECK(kind = 'session' OR length(name) > 0));
CREATE TABLE projects (id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id), name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(profile_id, name));
CREATE TABLE tags (id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id), name TEXT NOT NULL, UNIQUE(profile_id, name));
CREATE TABLE tasks (id TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload) AND id = json_extract(payload, '$.id')), ${c15TaskCols}, PRIMARY KEY(id), FOREIGN KEY(profile_id) REFERENCES profiles(id), FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE TABLE task_tags (task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, tag_id TEXT NOT NULL REFERENCES tags(id), PRIMARY KEY(task_id, tag_id));
CREATE TABLE series (id TEXT PRIMARY KEY, payload TEXT NOT NULL CHECK(json_valid(payload)));
CREATE TABLE task_versions (id TEXT PRIMARY KEY, version INTEGER NOT NULL); CREATE TABLE series_versions (id TEXT PRIMARY KEY, version INTEGER NOT NULL);
CREATE UNIQUE INDEX tasks_profile_external_id ON tasks(profile_id, external_id) WHERE external_id IS NOT NULL; CREATE INDEX tasks_profile_status ON tasks(profile_id, status); CREATE INDEX tasks_profile_due ON tasks(profile_id, due_at); CREATE UNIQUE INDEX tasks_profile_id_id ON tasks(profile_id, id);
CREATE TABLE task_dependencies (profile_id TEXT NOT NULL, dependent_id TEXT NOT NULL, blocker_id TEXT NOT NULL, PRIMARY KEY (profile_id, dependent_id, blocker_id), CHECK (dependent_id <> blocker_id), FOREIGN KEY (profile_id, dependent_id) REFERENCES tasks(profile_id, id), FOREIGN KEY (profile_id, blocker_id) REFERENCES tasks(profile_id, id)) WITHOUT ROWID;
CREATE INDEX task_dependencies_blocker ON task_dependencies(profile_id, blocker_id, dependent_id);
CREATE TABLE attachment_cleanup (profile_id TEXT NOT NULL, task_id TEXT NOT NULL, PRIMARY KEY(profile_id, task_id));
PRAGMA user_version = 7;`;

const rewriteV10TablesSql = `PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = FULL;
PRAGMA application_id = 1414480975;
CREATE TABLE profiles (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT;
CREATE TABLE op_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, profile TEXT REFERENCES profiles(id), entity_version INTEGER NOT NULL, event TEXT NOT NULL CHECK (json_valid(event)), from_version INTEGER, to_version INTEGER, outcome TEXT NOT NULL CHECK (outcome IN ('committed', 'rejected')), reason TEXT, actor_kind TEXT NOT NULL DEFAULT 'unknown' CHECK (actor_kind IN ('session', 'token', 'owner', 'scheduler', 'anonymous', 'unknown')), actor_label TEXT CHECK ((actor_kind = 'token') = (actor_label IS NOT NULL) AND (actor_label IS NULL OR length(actor_label) > 0)), CHECK ((outcome = 'committed' AND reason IS NULL) OR (outcome = 'rejected' AND reason IS NOT NULL AND length(reason) > 0))) STRICT;
CREATE INDEX op_log_profile_seq ON op_log(profile, seq); CREATE INDEX op_log_auth_refusal ON op_log (profile, actor, json_extract(event, '$.action'), json_extract(event, '$.detail'), json_extract(event, '$.occurred_at')) WHERE outcome = 'rejected' AND reason = 'auth'; CREATE INDEX IF NOT EXISTS op_log_profile_deletions ON op_log(profile, seq) WHERE outcome = 'committed' AND json_extract(event, '$.kind') = 'ProfileDeleted';
CREATE TABLE store_state (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), generation INTEGER NOT NULL CHECK (generation >= 1), public_generation TEXT NOT NULL DEFAULT 'initial' CHECK (length(public_generation) > 0)) STRICT; INSERT INTO store_state VALUES (1, 1, 'initial');
CREATE TABLE tasks (id TEXT PRIMARY KEY NOT NULL, profile_id TEXT NOT NULL REFERENCES profiles(id), payload TEXT NOT NULL CHECK (json_valid(payload)), version INTEGER GENERATED ALWAYS AS (json_extract(payload, '$.version')) VIRTUAL NOT NULL, CHECK (version >= 1 AND json_type(payload, '$.version') = 'integer'), CHECK (json_extract(payload, '$.id') IS id), CHECK (json_extract(payload, '$.profile_id') IS profile_id)) STRICT;
CREATE INDEX tasks_profile_id ON tasks(profile_id, id); CREATE UNIQUE INDEX tasks_id_profile ON tasks(id, profile_id); CREATE UNIQUE INDEX tasks_external_id ON tasks(profile_id, json_extract(payload, '$.external_id')) WHERE json_extract(payload, '$.external_id') IS NOT NULL; CREATE INDEX tasks_visible_series ON tasks(profile_id, json_extract(payload, '$.occurrence.series_id')) WHERE json_extract(payload, '$.deleted_at') IS NULL AND json_extract(payload, '$.occurrence.series_id') IS NOT NULL;
CREATE TABLE task_dependencies (profile_id TEXT NOT NULL, dependent_id TEXT NOT NULL, blocker_id TEXT NOT NULL, PRIMARY KEY (profile_id, dependent_id, blocker_id), CHECK (dependent_id <> blocker_id), FOREIGN KEY (dependent_id, profile_id) REFERENCES tasks(id, profile_id), FOREIGN KEY (blocker_id, profile_id) REFERENCES tasks(id, profile_id)) STRICT, WITHOUT ROWID; CREATE INDEX task_dependencies_blocker ON task_dependencies(profile_id, blocker_id, dependent_id);
CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL, profile_id TEXT NOT NULL REFERENCES profiles(id), name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (profile_id, name)) STRICT; CREATE TABLE tags (id TEXT PRIMARY KEY NOT NULL, profile_id TEXT NOT NULL REFERENCES profiles(id), name TEXT NOT NULL, UNIQUE (profile_id, name)) STRICT;
CREATE TABLE task_history (profile TEXT NOT NULL, task_id TEXT NOT NULL, seq INTEGER NOT NULL REFERENCES op_log(seq), PRIMARY KEY (profile, task_id, seq)) STRICT, WITHOUT ROWID; CREATE INDEX IF NOT EXISTS task_history_seq ON task_history(seq);
CREATE TABLE owner (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), passphrase_hash TEXT NOT NULL CHECK (passphrase_hash LIKE '$argon2id$%')) STRICT;
CREATE TABLE credentials (id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('session', 'token')), secret_hash TEXT NOT NULL UNIQUE CHECK (length(secret_hash) = 64 AND secret_hash NOT GLOB '*[^0-9a-f]*'), name TEXT UNIQUE, profile TEXT REFERENCES profiles(id), scope TEXT NOT NULL CHECK (scope IN ('read-only', 'read-write')), created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT, CHECK ((kind = 'session' AND name IS NULL AND profile IS NULL AND scope = 'read-write') OR (kind = 'token' AND name IS NOT NULL AND length(name) > 0))) STRICT;
CREATE TABLE series (id TEXT PRIMARY KEY NOT NULL, profile_id TEXT NOT NULL REFERENCES profiles(id), payload TEXT NOT NULL CHECK (json_valid(payload)), version INTEGER GENERATED ALWAYS AS (json_extract(payload, '$.row_version')) VIRTUAL NOT NULL, CHECK (version >= 1 AND json_type(payload, '$.row_version') = 'integer'), CHECK (json_extract(payload, '$.id') IS id), CHECK (json_extract(payload, '$.profile_id') IS profile_id)) STRICT;
CREATE TABLE purged_tasks (id TEXT PRIMARY KEY NOT NULL) STRICT; CREATE TABLE attachment_cleanup (profile_key TEXT NOT NULL, task_key TEXT NOT NULL, PRIMARY KEY(profile_key, task_key)) STRICT, WITHOUT ROWID;`;

function rewriteV10TriggersSql(): string {
  const txt = (v: string, p: string) =>
    `CASE WHEN json_type(${v}, '${p}') = 'text' THEN json_extract(${v}, '${p}') END`;
  const sc = (...ps: string[]) =>
    ps.map((p) => `SELECT ${txt("op.event", p)} AS task_id`);
  const arr = (a: string, ...fs: string[]) =>
    fs.map(
      (f) =>
        `SELECT ${txt("m.value", f)} AS task_id FROM json_each(op.event, '${a}') AS m WHERE m.type = 'object'`,
    );
  const pair = sc("$.before.id", "$.after.id");
  const edges = (p: string) => [
    ...arr(`${p}.added`, "$.dependent_id", "$.blocker_id"),
    ...arr(`${p}.removed`, "$.dependent_id", "$.blocker_id"),
  ];
  const rD = txt("v.value", "$.received.dependent_id");
  const rB = txt("v.value", "$.received.blocker_id");
  const recv = [rD, rB].map(
    (e) =>
      `SELECT ${e} AS task_id FROM json_each(op.event, '$.violations') AS v WHERE CASE WHEN v.type = 'object' THEN ${rD} <> '' AND ${rB} <> '' END`,
  );
  const groups: readonly [string, readonly string[]][] = [
    [
      "TaskCreated TaskMovedOut",
      [...sc("$.task.id"), ...edges("$.dependencies")],
    ],
    ["TaskEdited TaskReopened AttachmentAdded AttachmentRemoved", pair],
    [
      "TaskCompleted TaskCancelled",
      [...pair, ...arr("$.next_occurrences", "$.id")],
    ],
    ["TaskDeleted", [...pair, ...edges("$.dependencies")]],
    ["TaskPurged", [...sc("$.before.id"), ...edges("$.dependencies")]],
    [
      "TaskReverted",
      [
        ...arr("$.tasks", "$.before.id", "$.after.id"),
        ...edges("$.dependencies"),
      ],
    ],
    ["TaskMovedIn", sc("$.task.id")],
    ["DependencyAdded DependencyRemoved", sc("$.dependent_id", "$.blocker_id")],
    ["ReminderFired", sc("$.task_id")],
    ["TaskAttemptRejected", [...sc("$.task_id"), ...recv]],
    [
      "TaskHistoryRedacted",
      [
        "SELECT value AS task_id FROM json_each(op.event, '$.task_ids') WHERE type = 'text'",
        ...arr("$.replay.tasks", "$.before.id", "$.after.id"),
        ...edges("$.replay.dependencies"),
      ],
    ],
  ];
  const whenSql = groups
    .flatMap(([ks, sel]) =>
      ks
        .split(" ")
        .map(
          (k) =>
            `WHEN '${k}' THEN (SELECT json_group_array(DISTINCT task_id) FROM (${sel.join(" UNION ALL ")}) WHERE task_id <> '')`,
        ),
    )
    .join(" ");
  const ins = (src: string) =>
    `INSERT INTO task_history(profile, task_id, seq) SELECT op.profile, ids.value, op.seq FROM (${src}) AS op CROSS JOIN json_each(CASE json_extract(op.event, '$.kind') ${whenSql} END) AS ids WHERE op.profile IS NOT NULL;`;
  const guards =
    "profiles tasks task_dependencies projects tags task_history owner credentials series purged_tasks attachment_cleanup"
      .split(" ")
      .flatMap((t) =>
        ["INSERT", "UPDATE", "DELETE"].map(
          (a) =>
            `CREATE TRIGGER ${t}_domain_${a.toLowerCase()} BEFORE ${a} ON ${t} WHEN domain_write_allowed() != 1 BEGIN SELECT RAISE(ABORT, 'domain writes only'); END;`,
        ),
      );
  const src =
    "SELECT NEW.profile AS profile, NEW.event AS event, NEW.seq AS seq";
  return [
    "CREATE TRIGGER op_log_no_delete BEFORE DELETE ON op_log BEGIN SELECT RAISE(ABORT, 'op_log is append-only'); END;",
    "CREATE TRIGGER op_log_domain_insert BEFORE INSERT ON op_log WHEN domain_write_allowed() != 1 BEGIN SELECT RAISE(ABORT, 'domain writes only'); END;",
    "CREATE TRIGGER op_log_no_update BEFORE UPDATE ON op_log WHEN purge_history_allowed() != 1 OR NEW.seq IS NOT OLD.seq OR NEW.actor IS NOT OLD.actor OR NEW.actor_kind IS NOT OLD.actor_kind OR NEW.actor_label IS NOT OLD.actor_label OR NEW.profile IS NOT OLD.profile OR NEW.outcome IS NOT OLD.outcome OR NEW.reason IS NOT OLD.reason OR NEW.from_version IS NOT OLD.from_version OR NEW.to_version IS NOT OLD.to_version OR NEW.entity_version IS NOT 1 OR json_extract(NEW.event, '$.kind') IS NOT 'TaskHistoryRedacted' OR json_extract(NEW.event, '$.occurred_at') IS NOT json_extract(OLD.event, '$.occurred_at') OR json_extract(NEW.event, '$.original_kind') IS NOT CASE WHEN json_extract(OLD.event, '$.kind') = 'TaskHistoryRedacted' THEN json_extract(OLD.event, '$.original_kind') ELSE json_extract(OLD.event, '$.kind') END BEGIN SELECT RAISE(ABORT, 'op_log is append-only'); END;",
    ...guards,
    `CREATE TRIGGER task_history_on_insert AFTER INSERT ON op_log BEGIN ${ins(src)} END;`,
    `CREATE TRIGGER task_history_on_update AFTER UPDATE OF event ON op_log BEGIN DELETE FROM task_history WHERE seq = OLD.seq; ${ins(src)} END;`,
    "PRAGMA user_version = 10;",
  ].join("\n");
}

function seedPrivateSqlite(database: string, populate: (db: Database) => void) {
  mkdirSync(dirname(database), { recursive: true, mode: 0o700 });
  writeFileSync(database, "", { flag: "wx", mode: 0o600 });
  const db = new Database(database, { readwrite: true, strict: true });
  try {
    populate(db);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  } finally {
    db.close();
  }
  for (const path of [database, `${database}-wal`, `${database}-shm`])
    if (existsSync(path)) chmodSync(path, 0o600);
}

const runAll = (
  db: Database,
  sql: string,
  rows: readonly (readonly (string | number | null)[])[],
) => {
  const stmt = db.prepare(sql);
  for (const row of rows) stmt.run(...row);
  stmt.finalize();
};
const authEvt = (ts: string, action: string, cred: string | null) =>
  JSON.stringify({
    kind: "AuthChanged",
    entity_version: 1,
    occurred_at: ts,
    action,
    credential_id: cred,
  });

function seedM51(database: string, hash: string, rewrite: boolean) {
  seedPrivateSqlite(database, (db) => {
    db.exec(rewrite ? rewriteV10TablesSql : c15V7SchemaSql);
    runAll(db, "INSERT INTO profiles VALUES (?, ?, ?, ?)", [
      ["work", "work", M51_TS, M51_TS],
      ["foreign", "foreign", M51_TS, M51_TS],
    ]);
    runAll(
      db,
      "INSERT INTO projects VALUES (?, ?, ?, ?, ?)",
      M51_PROJECTS.map(([id, pid, name]) => [id, pid, name, M51_TS, M51_TS]),
    );
    runAll(db, "INSERT INTO tags VALUES (?, ?, ?)", M51_TAGS);
    db.prepare("INSERT INTO owner VALUES (1, ?)").run(hash);
    const sql = rewrite
      ? "INSERT INTO op_log(seq, actor, actor_kind, actor_label, profile, entity_version, event, from_version, to_version, outcome, reason) VALUES (1, 'owner', 'owner', NULL, NULL, 1, ?, NULL, NULL, 'committed', NULL)"
      : "INSERT INTO op_log(seq, actor, profile, entity_version, event, from_version, to_version, outcome, reason) VALUES (1, 'owner', NULL, 1, ?, NULL, NULL, 'committed', NULL)";
    db.prepare(sql).run(authEvt(M51_TS, "setupOwner", null));
    if (rewrite) db.exec(rewriteV10TriggersSql());
  });
}

function seedC15M55(database: string, hash: string) {
  seedPrivateSqlite(database, (db) => {
    db.exec(c15V7SchemaSql);
    runAll(db, "INSERT INTO profiles VALUES (?, ?, ?, ?)", [
      ["default", "default", M55_TS, M55_TS],
      ["foreign", "foreign", M55_TS, M55_TS],
    ]);
    db.prepare("INSERT INTO owner VALUES (1, ?)").run(hash);
    const op = db.prepare(
      "INSERT INTO op_log(seq, actor, profile, entity_version, event, from_version, to_version, outcome, reason) VALUES (?, ?, ?, 1, ?, ?, ?, 'committed', NULL)",
    );
    op.run(1, "owner", null, authEvt(M55_TS, "setupOwner", null), null, null);
    op.run(
      2,
      "owner",
      null,
      authEvt(M55_TS, "signIn", SEED_CRED_ID),
      null,
      null,
    );
    const nulls = Object.fromEntries(
      "description project_id scheduled_at due_at estimate_min occurrence completed_at deleted_at"
        .split(" ")
        .map((k) => [k, null]),
    );
    const baseTask = {
      ...nulls,
      entity_version: 1,
      row_version: 1,
      status: "open",
      source: "manual",
      tags: [],
      created_at: M55_TS,
      updated_at: M55_TS,
    };
    const insTask = db.prepare("INSERT INTO tasks(id, payload) VALUES (?, ?)");
    const insVer = db.prepare("INSERT INTO task_versions VALUES (?, 1)");
    for (const [
      idx,
      [id, profile_id, title, priority, energy],
    ] of M55_TASKS.entries()) {
      const task = { ...baseTask, id, profile_id, title, priority, energy };
      insTask.run(id, JSON.stringify(task));
      insVer.run(id);
      op.run(
        idx + 3,
        SEED_CRED_ID,
        profile_id,
        JSON.stringify({
          kind: "TaskCreated",
          entity_version: 1,
          occurred_at: M55_TS,
          task,
          series: null,
          project: null,
          tags: [],
        }),
        null,
        1,
      );
    }
    insTask.finalize();
    insVer.finalize();
    op.finalize();
  });
}

const [candidateBin, rawRewriteBin, receiptPath, scenarioPath, evidence] =
  process.argv.slice(2);
if (
  !candidateBin ||
  !rawRewriteBin ||
  !receiptPath ||
  !scenarioPath ||
  !evidence
) {
  throw new Error(
    "usage: m51-m55-seeded-oracle.ts <candidate bin> <rewrite bin> <build receipt> <scenario json> <evidence dir>",
  );
}
const bin: string = rawRewriteBin;
for (const path of [candidateBin, bin, receiptPath, scenarioPath, evidence])
  assert.ok(isAbsolute(path), `Supply absolute paths, not ${path}`);
const build = readRewriteBuild(bin, receiptPath);
const scenarioBytes = readFileSync(scenarioPath);
const scenario = await loadScenario(scenarioPath);
assert.equal(basename(scenarioPath, ".json"), scenario.id);
assert.ok(
  scenario.id === "http-m51-catalog-views-ordinary" ||
    scenario.id === "http-m55-dependencies",
  `Unsupported Scenario: ${scenario.id}`,
);

const controller = new AbortController();
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.once(name, () => controller.abort(new Error(name)));
const signal = AbortSignal.any([
  controller.signal,
  AbortSignal.timeout(280_000),
]);
const report = (event: object) => console.log(JSON.stringify(event));
const passphrase = `Private fixture ${randomUUID()}`;
const ownerHash = Bun.password.hashSync(passphrase, {
  algorithm: "argon2id",
  memoryCost: 65536,
  timeCost: 3,
});
const version = `todo 0.1.0 build=${build.source} contract=${build.contract}`;
const candidateRoots = new Set<string>();
const candidatePorts = new Set<number>();

const {
  String: Str,
  Int,
  Literal: Lit,
  Struct,
  Array: Arr,
  NullOr,
  optionalKey,
} = Schema;
const credReply = Schema.decodeUnknownSync(
  Struct({ credential: Schema.NonEmptyString }),
);
const taskWriteSchema = Schema.decodeUnknownSync(
  Struct({
    id: Str,
    status: Str,
    operation_position: Struct({ generation: Str, seq: Int }),
    version: optionalKey(Int),
    row_version: optionalKey(Int),
  }),
);
const taskCore = {
  id: Str,
  profile_id: Str,
  title: Str,
  priority: Str,
  energy: NullOr(Int),
};
const taskShowSchema = Schema.decodeUnknownSync(
  Struct({ ...taskCore, created_at: Str, updated_at: Str }),
);
const m55ReceiptSchema = Schema.decodeUnknownSync(
  Struct({
    fixture: Lit("m55-dependencies"),
    engine: Struct({ version: Str, sourceId: Str }),
    database: Str,
    timestamp: Lit(M55_TS),
    profiles: Arr(Str),
    tasks: Arr(Struct({ ...taskCore, version: Lit(1), seq: Int })),
    last_seq: Lit(8),
    generation: Lit("initial"),
  }),
);

function resolveM55SeedBinary(rewriteBin: string): string {
  const override = process.env.TODO_M55_DEPENDENCIES_SEED?.trim();
  if (override) {
    assert.ok(
      isAbsolute(override),
      "TODO_M55_DEPENDENCIES_SEED must be absolute",
    );
    assert.ok(
      existsSync(override),
      `Missing TODO_M55_DEPENDENCIES_SEED: ${override}`,
    );
    return override;
  }
  const bundled = join(rewriteBin, "m55-dependencies-seed");
  if (!existsSync(bundled)) {
    throw new Error(
      `Missing m55-dependencies-seed CLI at ${bundled} (or TODO_M55_DEPENDENCIES_SEED). PLATFORM Offer 8 (apps/server/test/fixtures/m55-dependencies-seed.ts) must be compiled beside libtodo-sqlite3.dylib before running http-m55-dependencies on the rewrite (ADR-0010).`,
    );
  }
  return bundled;
}

async function invokeM55RewriteSeed(context: Parameters<RewriteStorePrep>[0]) {
  const argv: readonly [string, ...string[]] = [
    resolveM55SeedBinary(bin),
    "--db",
    context.database,
    "--passphrase-stdin",
    "--timestamp",
    M55_TS,
  ];
  const run = await runGroupBytes(argv, {
    cwd: context.root,
    env: { ...context.env, HOME: context.home, USERPROFILE: context.home },
    stdin: `${passphrase}\n`,
    timeoutMs: 30_000,
    signal: context.signal,
  });
  const stderr = run.stderrBytes.toString("utf8");
  const stdout = run.stdoutBytes.toString("utf8");
  assert.equal(run.exitCode, 0, `m55-dependencies-seed failed: ${stderr}`);
  assert.equal(stderr, "", `m55-dependencies-seed wrote stderr: ${stderr}`);
  assert.equal(stdout.includes(passphrase), false, "Receipt leaked passphrase");
  assert.equal(stdout.includes("ses_"), false, "Receipt leaked session secret");
  const receipt = m55ReceiptSchema(JSON.parse(stdout));
  assert.deepEqual([...receipt.profiles], ["default", "foreign"]);
  assert.deepEqual(
    receipt.tasks,
    M55_TASKS.map(([id, profile_id, title, priority, energy], idx) => ({
      id,
      profile_id,
      title,
      priority,
      energy,
      version: 1,
      seq: idx + 3,
    })),
  );
  report({
    role: "rewrite",
    kind: "m55-seed-receipt",
    fixture: receipt.fixture,
    lastSeq: receipt.last_seq,
    generation: receipt.generation,
    tasks: receipt.tasks.length,
  });
}

function httpClient(
  session: Pick<Candidate15Session, "request">,
  activeSignal: AbortSignal,
) {
  const req = async (
    method: "GET" | "POST" | "DELETE",
    path: string,
    opts: { readonly token?: string; readonly body?: Schema.Json } = {},
  ) => {
    const response = await session.request(path, {
      method,
      signal: activeSignal,
      headers: {
        ...(opts.body !== undefined && { "content-type": "application/json" }),
        ...(opts.token !== undefined && {
          authorization: `Bearer ${opts.token}`,
        }),
      },
      ...(opts.body !== undefined && { body: JSON.stringify(opts.body) }),
    });
    return { status: response.status, text: await response.text() };
  };
  const json = async (
    method: "GET" | "POST" | "DELETE",
    path: string,
    opts?: { readonly token?: string; readonly body?: Schema.Json },
  ) => {
    const res = await req(method, path, opts);
    assert.equal(
      res.status,
      200,
      `${method} ${path} -> ${res.status}: ${res.text}`,
    );
    return JSON.parse(res.text) as Schema.Json;
  };
  const auth = async (
    specs: readonly (readonly [string, string, "read-only" | "read-write"])[],
  ) => {
    const owner = credReply(
      await json("POST", "/auth/sessions", { body: { passphrase } }),
    ).credential;
    const tokens = new Map<string, string>();
    for (const [name, profile, scope] of specs)
      tokens.set(
        name,
        credReply(
          await json("POST", "/auth/tokens", {
            token: owner,
            body: { name, profile, scope },
          }),
        ).credential,
      );
    return {
      owner,
      get: (n: string) => {
        const t = tokens.get(n);
        assert.ok(t);
        return t;
      },
    };
  };
  const assertWrite = async (
    method: "POST" | "DELETE",
    path: string,
    token: string,
    seq: number,
    body?: Schema.Json,
  ) => {
    const wrote = taskWriteSchema(
      await json(
        method,
        path,
        body === undefined ? { token } : { token, body },
      ),
    );
    assert.deepEqual(wrote.operation_position, { generation: "initial", seq });
    return wrote;
  };
  return { req, json, auth, assertWrite };
}

async function setupSeededSession(
  role: "candidate" | "rewrite",
  session: Candidate15Session | RewriteSession,
  database: string,
  sig: AbortSignal,
): Promise<RecipeSession> {
  const http = httpClient(session, sig);
  if (scenario.id === "http-m51-catalog-views-ordinary") {
    const { owner, get } = await http.auth([
      ["ordinary-writer", "work", "read-write"],
      ["ordinary-read", "work", "read-only"],
      ["ordinary-foreign", "foreign", "read-write"],
    ]);
    const [writer, reader, foreign] = [
      get("ordinary-writer"),
      get("ordinary-read"),
      get("ordinary-foreign"),
    ];
    const profs = (await http.json("GET", "/profiles", {
      token: owner,
    })) as Array<{ id: string; created_at: string }>;
    assert.deepEqual(
      profs
        .map((p) => [p.id, p.created_at] as const)
        .sort((a, b) => a[0].localeCompare(b[0])),
      [
        ["foreign", M51_TS],
        ["work", M51_TS],
      ],
    );
    const projs = (await http.json("GET", "/profiles/work/projects", {
      token: reader,
    })) as Array<{ id: string; name: string }>;
    assert.deepEqual(
      projs.map((p) => [p.id, p.name]),
      M51_PROJECTS.filter(([, p]) => p === "work").map(([id, , n]) => [id, n]),
    );
    const tags = (await http.json("GET", "/profiles/work/tags", {
      token: reader,
    })) as Array<{ id: string; name: string }>;
    assert.deepEqual(
      tags.map((t) => [t.id, t.name]),
      M51_TAGS.filter(([, p]) => p === "work").map(([id, , n]) => [id, n]),
    );
    const closed = await http.assertWrite(
      "POST",
      "/profiles/work/tasks",
      writer,
      6,
      { title: "Closed setup" },
    );
    const done = await http.assertWrite(
      "POST",
      `/profiles/work/tasks/${closed.id}/transition`,
      writer,
      7,
      { from_version: 1, action: "complete" },
    );
    assert.equal(done.status, "done");
    await http.assertWrite("POST", "/profiles/foreign/tasks", foreign, 8, {
      title: "Foreign open",
    });
    return {
      ...(session as unknown as Record<string, unknown>),
      request: (path, options) => session.request(path, options),
      cliBytes: (argv, options) => session.cliBytes(argv, options),
      recipe: {
        credentials: new Map([
          ["ordinary-writer", writer],
          ["ordinary-read", reader],
        ]),
      },
      storeUserVersion: readUserVersion(database),
    };
  }
  const { owner, get } = await http.auth([
    ["m55-writer", "default", "read-write"],
    ["m55-reader", "default", "read-only"],
  ]);
  const [writer, reader] = [get("m55-writer"), get("m55-reader")];
  for (const [id, pid, title, priority, energy] of M55_TASKS) {
    const s = taskShowSchema(
      await http.json("GET", `/profiles/${pid}/tasks/${id}`, {
        token: pid === "default" ? reader : owner,
      }),
    );
    assert.deepEqual(
      [
        s.id,
        s.profile_id,
        s.title,
        s.priority,
        s.energy,
        s.created_at,
        s.updated_at,
      ],
      [id, pid, title, priority, energy, M55_TS, M55_TS],
    );
  }
  const del = await http.assertWrite(
    "DELETE",
    `/profiles/default/tasks/${M55_HIDDEN_ID}?from_version=1`,
    writer,
    12,
  );
  assert.equal(role === "rewrite" ? del.version : del.row_version, 2);
  assert.equal(
    (
      await http.req("GET", `/profiles/default/tasks/${M55_HIDDEN_ID}`, {
        token: reader,
      })
    ).status,
    404,
  );
  return {
    ...(session as unknown as Record<string, unknown>),
    request: (path, options) => session.request(path, options),
    cliBytes: (argv, options) => session.cliBytes(argv, options),
    recipe: {
      credentials: new Map([
        ["m55-owner", owner],
        ["m55-writer", writer],
        ["m55-reader", reader],
      ]),
    },
  };
}

report({
  run: "seeded-oracle",
  scenario: scenario.id,
  scenarioSha256: createHash("sha256").update(scenarioBytes).digest("hex"),
  steps: scenario.steps.length,
  startedAt: new Date().toISOString(),
});
const result = await withCandidate15Runner(
  {
    binDirectory: candidateBin,
    signal,
    onIsolation: (controls) => report({ role: "candidate", controls }),
    onGroupExit(pgid, remaining, unreaped) {
      report({ role: "candidate", pgid, remaining, unreaped });
      assert.equal(remaining + unreaped, 0);
    },
    onListen: (pgid, port) => report({ role: "candidate", pgid, port }),
  },
  async (candidate) => {
    assert.equal(
      candidate.identity.source,
      "d9a9ef9a8f7f1c49ba309025d33016471389669f",
    );
    const isM51 = scenario.id === "http-m51-catalog-views-ordinary";
    return runOracle<RecipeSession, RecipeSession>(scenario, {
      signal,
      candidate: {
        identity: { kind: "compiled", ...candidate.identity },
        drivers: { http: recipeDriver() },
        withSession: (use) =>
          candidate.withSession(
            async (session) => {
              const root = dirname(session.home);
              assert.equal(candidateRoots.has(root), false, "Reused scratch");
              candidateRoots.add(root);
              candidatePorts.add(session.port);
              report({
                role: "candidate",
                kind: "scratch-created",
                root,
                port: session.port,
              });
              return use(
                await setupSeededSession(
                  "candidate",
                  session,
                  session.database,
                  signal,
                ),
              );
            },
            {
              prepareStore: ({ database }) =>
                isM51
                  ? seedM51(database, ownerHash, false)
                  : seedC15M55(database, ownerHash),
            },
          ),
      },
      rewrite: {
        identity: {
          kind: "compiled",
          source: build.source,
          sha256: { cli: build.sha256.cli, server: build.sha256.server },
          version,
        },
        drivers: { http: recipeDriver() },
        withSession: (use, active) =>
          withRewriteSession(
            {
              build,
              passphrase,
              initPassphrase: false,
              signal: active,
              report,
              profileName: isM51 ? "work" : "default",
              prepareStore: (ctx) =>
                isM51
                  ? seedM51(ctx.database, ownerHash, true)
                  : invokeM55RewriteSeed(ctx),
            },
            async (session) => {
              assert.equal(session.version, version);
              return use(
                await setupSeededSession(
                  "rewrite",
                  session,
                  session.database,
                  active,
                ),
              );
            },
          ),
      },
    });
  },
);
const out = join(evidence, `${scenario.id}.json`);
assert.equal(existsSync(out), false, "Refusing to overwrite a result");
const text = `${JSON.stringify(result)}\n`;
writeFileSync(out, text, { flag: "wx", mode: 0o600 });
for (const root of candidateRoots) assert.equal(existsSync(root), false);
for (const port of candidatePorts) requireReleasedListener(port);
const counts: Record<string, number> = {};
for (const difference of result.differences)
  counts[difference.kind] = (counts[difference.kind] ?? 0) + 1;
report({
  verdict: result.kind,
  resultSha256: createHash("sha256").update(text).digest("hex"),
  differencesByKind: counts,
  unwitnessed: result.unwitnessed.length,
  runs: [result.candidate.result, result.rewrite.result].map((run) => ({
    kind: run.kind,
    steps: run.steps.length,
    ...(run.kind === "failed" && { failure: run.failure }),
  })),
  endedAt: new Date().toISOString(),
});
process.exit(result.kind === "matched" ? 0 : 1);

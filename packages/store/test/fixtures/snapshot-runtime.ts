import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Instant, ProfileId, TaskId, Version } from "@todo/domain";
import { Effect } from "effect";
import { hexKey } from "../../src/attachments/purge-cleanup.ts";
import {
  createAuthority,
  initializeOwnerAndProfile,
  loadPackagedEngine,
  openStore,
  type StorageObservation,
  type Store,
} from "../../src/index.ts";
import { restoreSnapshot } from "../../src/snapshots/restore.ts";
import { createOwnerSnapshot } from "../../src/sqlite/owner-snapshot.ts";
import { openedByMigration, withWriter } from "../../src/sqlite/store.ts";

const [mode, directory, ...extra] = process.argv.slice(2);
if (!mode || !directory)
  throw new Error("Expected a case and a scratch directory");
const scratch: string = directory;
const path = join(scratch, "todo.db");
const profile = ProfileId.make("work");
const passphrase = "one private fixture passphrase";
const engine = loadPackagedEngine();
const now = () => Date.parse("2026-11-21T10:11:12.000Z");
const occurredAt = Instant.make("2026-11-21T10:11:12.000Z");

function using<A>(
  walByteLimit: number,
  body: (store: Store) => Promise<A>,
  observe?: (sample: StorageObservation) => void,
) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({ path, walByteLimit, ...(observe && { observe }) }),
        (store) => Effect.promise(() => body(store)),
      ),
    ),
  );
}

async function setup(store: Store, existing = false) {
  if (!existing) {
    const initialized = await initializeOwnerAndProfile(
      store,
      { profile, passphrase },
      now,
    );
    if (initialized.kind !== "initialized")
      throw new Error("Expected scratch Owner");
  }
  const authority = createAuthority(store, { now });
  const session = await authority.signIn(passphrase);
  if (session.kind !== "issued") throw new Error("Expected scratch Session");
  const credential = session.issued.credential;
  const generation = () => store.readCut(() => null).marker.generation;
  return {
    authority,
    async create(id: string, title: string, description?: string) {
      const result = await authority.append({
        credential,
        profile,
        generation: generation(),
        occurredAt,
        command: {
          kind: "CreateTask",
          id: TaskId.make(id),
          title,
          ...(description === undefined ? {} : { description }),
        },
      });
      if (result.kind !== "Committed")
        throw new Error(`Expected a Task: ${JSON.stringify(result)}`);
      return result;
    },
    /** An ordinary write: its kind, or for a Failed one the message of its cause. */
    async attempt(id: string, title: string) {
      const result = await authority.append({
        credential,
        profile,
        generation: generation(),
        occurredAt,
        command: { kind: "CreateTask", id: TaskId.make(id), title },
      });
      return result.kind === "Failed"
        ? { kind: result.kind, cause: message(result.cause) }
        : { kind: result.kind };
    },
    async remove(id: string) {
      const result = await authority.append({
        credential,
        profile,
        generation: generation(),
        occurredAt,
        command: {
          kind: "DeleteTask",
          id: TaskId.make(id),
          expectedVersion: Version.make(1),
        },
      });
      if (result.kind !== "Committed")
        throw new Error(`Expected a Delete: ${JSON.stringify(result)}`);
      return result;
    },
    /** Purges a deleted Task, as the Owner route does, and times the call. */
    async purge(id: string) {
      const stored = read(`SELECT version FROM tasks WHERE id = '${id}'`);
      const target = {
        credential,
        profile,
        task: TaskId.make(id),
        generation: generation(),
      };
      const input = {
        from_version: Version.make(
          Number((stored[0] as { version: number }).version),
        ),
      };
      const started = performance.now();
      const result = await authority.appendPurge(target, input);
      return { result, ms: performance.now() - started };
    },
  };
}

const quick = (file: string) => {
  const db = new Database(file, { readonly: true, strict: true });
  try {
    return db.query("PRAGMA quick_check").values();
  } finally {
    db.close(true);
  }
};
const walBytes = () =>
  existsSync(`${path}-wal`) ? statSync(`${path}-wal`).size : 0;
const read = (sql: string) => {
  const db = new Database(path, { readonly: true, strict: true });
  try {
    return db.query(sql).all();
  } finally {
    db.close(true);
  }
};
const marker = (file: string, text: string) =>
  existsSync(file) && readFileSync(file).includes(text);

async function walOrder() {
  const samples: StorageObservation[] = [];
  return using(
    4 * 1024 * 1024,
    async (store) => {
      const fixture = await setup(store);
      for (let index = 0; index < 5; index++)
        await fixture.create(`before-${index}`, `before ${index}`);
      const base = createOwnerSnapshot(store, "base", now);
      await fixture.create("after", "after");
      samples.length = 0;
      const report = restoreSnapshot(store, base.id, { dryRun: false, now });
      const writes = samples
        .filter(({ operation }) => operation === "write")
        .map((sample) =>
          sample.stage === "wal.checkpoint"
            ? `${sample.stage}:${sample.metadata.mode}:${sample.metadata.result}:${sample.metadata.wal_bytes}`
            : sample.stage,
        );
      return {
        case: "wal-order",
        writes,
        seq_after: report.seq_after,
        walAfter: walBytes(),
      };
    },
    (sample) => samples.push(sample),
  );
}

async function walLarge() {
  const limit = 128 * 1024;
  return using(limit, async (store) => {
    const fixture = await setup(store);
    const text = "d".repeat(600);
    for (let index = 0; index < 300; index++)
      await fixture.create(`bulk-${index}`, `bulk ${index}`, text);
    const base = createOwnerSnapshot(store, "base", now);
    for (let index = 0; index < 40; index++)
      await fixture.create(`late-${index}`, `late ${index}`, text);
    const report = restoreSnapshot(store, base.id, { dryRun: false, now });
    const walAfter = walBytes();
    const next = await fixture.create("admitted", "admitted after the Restore");
    return {
      case: "wal-large",
      limit,
      snapshotBytes: base.size,
      peak: report.wal_peak_bytes,
      walAfter,
      quick: quick(path),
      counts: report.task_counts,
      nextWrite: next.kind,
    };
  });
}

async function cleanup() {
  return using(4 * 1024 * 1024, async (store) => {
    const fixture = await setup(store);
    await fixture.create("kept", "kept");
    const purged = "purged-task";
    const stray = "unpurged-task";
    const root = join(scratch, "attachments", hexKey("work"));
    const queue = (id: string) =>
      withWriter(store, (writer) =>
        writer.run(
          "INSERT INTO attachment_cleanup (profile_key, task_key) VALUES (?, ?)",
          hexKey("work"),
          hexKey(id),
        ),
      );
    for (const id of [purged, stray]) {
      const dir = join(root, hexKey(id));
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(join(dir, "image.png"), "x", { mode: 0o600 });
    }
    // The Snapshot itself holds a stray queue row, for an id that is not Purged.
    queue(stray);
    const base = createOwnerSnapshot(store, "base", now);
    // The live database then queues the erasure of a Purged id.
    withWriter(store, (writer) =>
      writer.run("INSERT INTO purged_tasks (id) VALUES (?)", purged),
    );
    queue(purged);
    restoreSnapshot(store, base.id, { dryRun: false, now });
    return {
      case: "cleanup",
      purged: read("SELECT id FROM purged_tasks ORDER BY id"),
      queue: read("SELECT profile_key, task_key FROM attachment_cleanup"),
      purgedDirectory: existsSync(join(root, hexKey(purged))),
      strayDirectory: existsSync(join(root, hexKey(stray))),
      journal: JSON.parse(
        readFileSync(join(scratch, "snapshots", "purged.json"), "utf8"),
      ),
    };
  });
}

// Measurement, not a rule: a Restore on a large database, dry runs and alternating applies.
async function large() {
  const count = Number(extra[0] ?? 8000);
  return using(64 * 1024 * 1024, async (store) => {
    const fixture = await setup(store);
    const text = "d".repeat(1000);
    const started = performance.now();
    for (let index = 0; index < count; index++)
      await fixture.create(`bulk-${index}`, `bulk ${index}`, text);
    const populate_ms = performance.now() - started;
    const created = performance.now();
    const base = createOwnerSnapshot(store, "base", now);
    const create_ms = performance.now() - created;
    for (let index = 0; index < 40; index++)
      await fixture.create(`late-${index}`, `late ${index}`, text);
    const dry: number[] = [];
    for (let round = 0; round < 3; round++) {
      const at = performance.now();
      restoreSnapshot(store, base.id, { dryRun: true, now });
      dry.push(performance.now() - at);
    }
    const applies: {
      target: string;
      ms: number;
      wal_peak_bytes: number;
      database_bytes: number;
      stage_bytes: number;
      safety_bytes: number;
    }[] = [];
    let target: string = base.id;
    for (let round = 0; round < 4; round++) {
      const database_bytes = statSync(path).size;
      const at = performance.now();
      const report = restoreSnapshot(store, target, { dryRun: false, now });
      const ms = performance.now() - at;
      if (report.dry_run || !report.safety_snapshot)
        throw new Error("Expected an applied Restore");
      const stage_bytes = statSync(
        join(scratch, "snapshots", `${target}.sqlite`),
      ).size;
      applies.push({
        target: round % 2 === 0 ? "base" : "newer",
        ms,
        wal_peak_bytes: report.wal_peak_bytes,
        database_bytes,
        stage_bytes,
        safety_bytes: report.safety_snapshot.size,
      });
      target = report.safety_snapshot.id;
    }
    return {
      case: "large",
      count,
      populate_ms,
      create_ms,
      snapshotBytes: base.size,
      dry,
      applies,
      walLimit: 64 * 1024 * 1024,
    };
  });
}

// A real schema-8 database, migrated by opening it.
async function openOld() {
  const [secret, task] = extra;
  if (!secret || !task) throw new Error("Expected a marker and a Task id");
  const store = await using(4 * 1024 * 1024, async (opened) => {
    const history = opened.readCut((lease) =>
      lease.all(
        "SELECT seq, json_extract(event, '$.kind') AS kind, json_extract(event, '$.original_kind') AS original FROM op_log ORDER BY seq",
      ),
    ).value;
    return { migrated: openedByMigration(opened), history };
  });
  const snapshots = join(scratch, "snapshots");
  const manifests = readdirSync(snapshots)
    .filter((name) => /^[a-f0-9-]{36}\.json$/.test(name))
    .map((name) => JSON.parse(readFileSync(join(snapshots, name), "utf8")))
    .map((value) => ({
      reason: value.reason,
      schema_version: value.schema_version,
      seq: value.seq,
      secret: marker(join(snapshots, `${value.id}.sqlite`), secret),
      version: new Database(join(snapshots, `${value.id}.sqlite`), {
        readonly: true,
      })
        .query("PRAGMA user_version")
        .values()[0]?.[0],
    }))
    .sort((a, b) => a.reason.localeCompare(b.reason));
  return {
    case: "open-old",
    ...store,
    version: read("PRAGMA user_version"),
    purged: read("SELECT id FROM purged_tasks ORDER BY id"),
    task,
    manifests,
    liveSecret: marker(path, secret) || marker(`${path}-wal`, secret),
  };
}

// The Purged-id journal beside the database (P1 7fd79a4f). It built against the
// base commit of that unit; since M6-8a the two faulted-Purge cases also read
// `store.journalPending()`, which that base lacks.
const erased = "P1_PURGE_JOURNAL_MARKER";
const snapshotsFolder = join(scratch, "snapshots");
const journalFile = join(snapshotsFolder, "purged.json");
const attachmentRoot = join(scratch, "attachments", hexKey("work"));
const taskFolder = (id: string) => join(attachmentRoot, hexKey(id));
const journalValue = () =>
  existsSync(journalFile) && statSync(journalFile).isFile()
    ? JSON.parse(readFileSync(journalFile, "utf8"))
    : null;
const leaks = () =>
  [path, `${path}-wal`].filter((file) => marker(file, erased));
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const refused = (run: () => unknown) => {
  try {
    run();
    return null;
  } catch (error) {
    return message(error);
  }
};

function captureLog() {
  const lines: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  return {
    lines,
    stop() {
      process.stderr.write = original;
    },
  };
}

async function purgeJournal() {
  return using(4 * 1024 * 1024, async (store) => {
    const fixture = await setup(store);
    await fixture.create("kept", "kept");
    const results: Record<string, string> = {};
    const journals: Record<string, unknown> = {};
    for (const id of ["gone-b", "gone-a"]) {
      await fixture.create(id, `title ${erased}`, `description ${erased}`);
      await fixture.remove(id);
      results[id] = (await fixture.purge(id)).result.kind;
      journals[id] = journalValue();
    }
    return {
      case: "purge-journal",
      results,
      journals,
      mode: statSync(journalFile).mode & 0o777,
      temporaries: readdirSync(snapshotsFolder).filter((name) =>
        name.endsWith(".tmp"),
      ),
      purged: read("SELECT id FROM purged_tasks ORDER BY id"),
      leaks: leaks(),
    };
  });
}

// An older copy of the database and its WAL is swapped in before any Restore.
async function swapIn() {
  const older = join(scratch, "older");
  mkdirSync(older, { mode: 0o700 });
  const copy = join(older, "todo.db");
  const purged = await using(4 * 1024 * 1024, async (store) => {
    const fixture = await setup(store);
    await fixture.create("kept", "kept");
    await fixture.create("gone", `title ${erased}`, `description ${erased}`);
    await fixture.remove("gone");
    copyFileSync(path, copy);
    copyFileSync(`${path}-wal`, `${copy}-wal`);
    const olderHoldsMarker =
      marker(copy, erased) || marker(`${copy}-wal`, erased);
    await fixture.purge("gone");
    return { olderHoldsMarker, journal: journalValue(), leaks: leaks() };
  });
  rmSync(`${path}-wal`, { force: true });
  rmSync(`${path}-shm`, { force: true });
  copyFileSync(copy, path);
  copyFileSync(`${copy}-wal`, `${path}-wal`);
  const reopened = await using(4 * 1024 * 1024, async () => ({
    purgedAfterOpen: read("SELECT id FROM purged_tasks ORDER BY id"),
    mentions: read(
      `SELECT count(*) AS n FROM op_log WHERE event LIKE '%${erased}%'`,
    ),
    redactions: read(
      "SELECT count(*) AS n FROM op_log WHERE json_extract(event, '$.kind') = 'TaskHistoryRedacted'",
    ),
    leaks: leaks(),
  }));
  return { case: "swap-in", ...purged, reopened };
}

// A directory where the journal file belongs: the Purge commits, the write fails.
async function faultedPurge(store: Store, attachment: boolean) {
  const fixture = await setup(store);
  await fixture.create("kept", "kept");
  await fixture.create("gone", `title ${erased}`, `description ${erased}`);
  if (attachment) {
    mkdirSync(taskFolder("gone"), { recursive: true, mode: 0o700 });
    writeFileSync(join(taskFolder("gone"), "image.png"), "x", { mode: 0o600 });
  }
  await fixture.remove("gone");
  mkdirSync(snapshotsFolder, { recursive: true, mode: 0o700 });
  mkdirSync(journalFile);
  const pendingBefore = store.journalPending();
  const purge = await fixture.purge("gone");
  return {
    fixture,
    kind: purge.result.kind,
    pendingBefore,
    pendingAfter: store.journalPending(),
  };
}

// The journal write fails after the commit; the next write heals it first, or is refused.
async function purgeFault() {
  const log = captureLog();
  try {
    return await using(4 * 1024 * 1024, async (store) => {
      const { fixture, kind, pendingBefore, pendingAfter } = await faultedPurge(
        store,
        true,
      );
      const blocked = await fixture.attempt("blocked", "blocked");
      const rawBlocked = refused(() => withWriter(store, () => 1));
      const pendingWhileRefused = store.journalPending();
      const readsStillWork = store.readCut(() => "read").value;
      const stillFaulted = statSync(journalFile).isDirectory();
      rmdirSync(journalFile);
      const rolledBack = refused(() =>
        withWriter(store, () => {
          throw new Error("rolled back by the fixture");
        }),
      );
      const healedBeforeItsBody = journalValue();
      const pendingAfterHeal = store.journalPending();
      const next = (await fixture.create("later", "later")).kind;
      return {
        case: "purge-fault",
        kind,
        pending: {
          before: pendingBefore,
          afterPurge: pendingAfter,
          whileRefused: pendingWhileRefused,
          afterHeal: pendingAfterHeal,
        },
        log: log.lines,
        attachmentFolder: existsSync(taskFolder("gone")),
        blocked,
        rawBlocked,
        readsStillWork,
        stillFaulted,
        blockedTask: read("SELECT id FROM tasks WHERE id = 'blocked'"),
        rolledBack,
        healedBeforeItsBody,
        next,
        journal: journalValue(),
        purged: read("SELECT id FROM purged_tasks ORDER BY id"),
        leaks: leaks(),
      };
    });
  } finally {
    log.stop();
  }
}

// The same fault, then a restart: the open heals the journal before serving.
async function crashReopen() {
  const log = captureLog();
  const first = await (async () => {
    try {
      return await using(4 * 1024 * 1024, async (store) => {
        const { kind, pendingAfter } = await faultedPurge(store, false);
        return { kind, log: log.lines.length, pendingAtClose: pendingAfter };
      });
    } finally {
      log.stop();
    }
  })();
  const faulted = statSync(journalFile).isDirectory();
  rmdirSync(journalFile);
  const reopened = await using(4 * 1024 * 1024, async (store) => ({
    journal: journalValue(),
    pending: store.journalPending(),
    purged: read("SELECT id FROM purged_tasks ORDER BY id"),
    leaks: leaks(),
  }));
  return { case: "crash-reopen", ...first, faulted, reopened };
}

// A Purge that rolls back (a stored Snapshot fails its checksum, after the
// pre-purge Snapshot) leaves the journal byte for byte as it was.
async function rollback() {
  return using(4 * 1024 * 1024, async (store) => {
    const fixture = await setup(store);
    for (const id of ["gone-a", "gone-b"]) {
      await fixture.create(id, `title ${erased}`);
      await fixture.remove(id);
    }
    await fixture.purge("gone-a");
    const before = readFileSync(journalFile);
    const base = createOwnerSnapshot(store, "base", now);
    const manifest = join(snapshotsFolder, `${base.id}.json`);
    writeFileSync(
      manifest,
      JSON.stringify(
        {
          ...JSON.parse(readFileSync(manifest, "utf8")),
          sha256: "0".repeat(64),
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    const listing = readdirSync(snapshotsFolder).sort();
    const refusal = await fixture
      .purge("gone-b")
      .then(({ result }) => result, message);
    return {
      case: "rollback",
      corrupt: base.id,
      refusal,
      unchanged: before.equals(readFileSync(journalFile)),
      journal: journalValue(),
      purged: read("SELECT id FROM purged_tasks ORDER BY id"),
      second: read(
        "SELECT id, json_extract(payload, '$.deleted_at') IS NOT NULL AS deleted FROM tasks WHERE id = 'gone-b'",
      ),
      folderUnchanged:
        readdirSync(snapshotsFolder).sort().join() === listing.join(),
    };
  });
}

// A Purge that a fault of the Snapshots folder stops, before anything commits:
// the typed refusal or the storage fault, and the folder, the journal and the
// Operation log stay as they were.
async function refuse() {
  const [fault = "symlink"] = extra;
  const named = "01234567-89ab-4cde-8f01-23456789abcd";
  return using(4 * 1024 * 1024, async (store) => {
    const fixture = await setup(store);
    for (const id of ["gone-a", "gone-b"]) {
      await fixture.create(id, `title ${erased}`);
      await fixture.remove(id);
    }
    await fixture.purge("gone-a");
    const base = createOwnerSnapshot(store, "base", now);
    let folder = snapshotsFolder;
    const manifestOf = (id: string) => join(snapshotsFolder, `${id}.json`);
    if (fault === "symlink" || fault === "file") {
      folder = `${snapshotsFolder}-real`;
      renameSync(snapshotsFolder, folder);
      if (fault === "symlink") symlinkSync(folder, snapshotsFolder);
      else writeFileSync(snapshotsFolder, "", { mode: 0o600 });
    } else if (fault === "directory-manifest")
      mkdirSync(manifestOf(named), { mode: 0o700 });
    else if (fault === "mismatch")
      copyFileSync(manifestOf(base.id), manifestOf(named));
    else if (fault === "garbage")
      writeFileSync(manifestOf(named), "not json {", { mode: 0o600 });
    else if (fault === "sidecar")
      writeFileSync(`${base.path}-wal`, "", { mode: 0o600 });
    else throw new Error(`Unknown fault ${fault}`);
    const journal = readFileSync(join(folder, "purged.json"));
    const listing = readdirSync(folder).sort();
    const operations = () =>
      read("SELECT count(*) AS rows, max(seq) AS last FROM op_log");
    const before = operations();
    const refusal = await fixture
      .purge("gone-b")
      .then(({ result }) => result, message);
    return {
      case: "refuse",
      fault,
      named,
      refusal,
      journalUnchanged: journal.equals(
        readFileSync(join(folder, "purged.json")),
      ),
      folderUnchanged: readdirSync(folder).sort().join() === listing.join(),
      operationsUnchanged:
        JSON.stringify(operations()) === JSON.stringify(before),
      purged: read("SELECT id FROM purged_tasks ORDER BY id"),
      second: read(
        "SELECT id, json_extract(payload, '$.deleted_at') IS NOT NULL AS deleted FROM tasks WHERE id = 'gone-b'",
      ),
    };
  });
}

// A damaged journal is rewritten from the Purged Tasks at open, never read as [].
async function damaged() {
  const [variant = "zero", purges = "yes"] = extra;
  const content: Record<string, string> = {
    zero: "",
    torn: '[\n  "gone',
    object: '{"ids":["gone"]}',
    null: "null",
  };
  const text = content[variant];
  if (text === undefined) throw new Error(`Unknown damage ${variant}`);
  await using(4 * 1024 * 1024, async (store) => {
    const fixture = await setup(store);
    if (purges === "yes") {
      await fixture.create("gone", `title ${erased}`);
      await fixture.remove("gone");
      await fixture.purge("gone");
    } else createOwnerSnapshot(store, "base", now);
  });
  writeFileSync(journalFile, text, { mode: 0o600 });
  const reopened = await using(4 * 1024 * 1024, async () => ({
    journal: journalValue(),
    bytes: statSync(journalFile).size > 0,
    purged: read("SELECT id FROM purged_tasks ORDER BY id"),
  }));
  return { case: "damaged", variant, purges, reopened };
}

// P2 8b18243a: the staged JSON files that a killed process leaves in the
// snapshots folder. Nothing here imports a symbol that the base commit lacks.
// The volume is case insensitive: UP is only ever planted in capitals, so no
// name here equals another one with its case folded.
const [U5, U6, U7, UP] = [
  "abcdef01-2345-4678-89ab-cdef01234567",
  "fedcba98-7654-4321-8abc-def012345678",
  "0123abcd-ef01-4234-9567-89abcdef0123",
  "deadbeef-dead-4bee-8fed-deadbeefdead",
] as const;
const dead = {
  journal: `purged.json.${U5}.tmp`,
  manifest: `${U6}.json.${U5}.tmp`,
  staged: `${U7}.json.tmp`,
} as const;
const lookalikes = [
  "notes.json.tmp",
  "purged.json.tmp",
  `notes.json.${U5}.tmp`,
  `purged.json.${U5}.tmp.bak`,
  `purged.json.${UP.toUpperCase()}.tmp`,
  `${UP.toUpperCase()}.json.tmp`,
  `${U6}.sqlite.json.tmp`,
  `${U7}.json.tmp.${U5}`,
  `${U7}.json.tmp.bak`,
  `${U7}.sqlite.json.tmp`,
] as const;
const plantFile = (folder: string, name: string, text = "{") =>
  writeFileSync(join(folder, name), text, { mode: 0o600 });

// A killed process left all three kinds, with look-alikes among them: only the
// three go, before the first write, and no row of the Operation log changes.
async function sweepTemporaries() {
  const base = await using(4 * 1024 * 1024, async (store) => {
    const fixture = await setup(store);
    await fixture.create("kept", "kept");
    return createOwnerSnapshot(store, "base", now).id;
  });
  plantFile(snapshotsFolder, "purged.json", "[]");
  for (const name of [...Object.values(dead), ...lookalikes])
    plantFile(snapshotsFolder, name);
  mkdirSync(join(snapshotsFolder, "nested"), { mode: 0o700 });
  for (const name of Object.values(dead))
    plantFile(join(snapshotsFolder, "nested"), name);
  plantFile(scratch, dead.journal);
  const before = readdirSync(snapshotsFolder).sort();
  const seqBefore = read("SELECT max(seq) AS seq FROM op_log");
  const opened = await using(4 * 1024 * 1024, async () =>
    readdirSync(snapshotsFolder).sort(),
  );
  return {
    case: "sweep-temporaries",
    removed: before.filter((name) => !opened.includes(name)),
    added: opened.filter((name) => !before.includes(name)),
    kept: opened.filter((name) =>
      (lookalikes as readonly string[]).includes(name),
    ),
    real: {
      manifest: opened.includes(`${base}.json`),
      copy: opened.includes(`${base}.sqlite`),
      journal: readFileSync(journalFile, "utf8"),
    },
    nested: readdirSync(join(snapshotsFolder, "nested")).sort(),
    beside: existsSync(join(scratch, dead.journal)),
    seq: {
      before: seqBefore,
      after: read("SELECT max(seq) AS seq FROM op_log"),
    },
  };
}

// A snapshots folder that is a symlink: the sweep does not follow it.
async function sweepSymlink() {
  await using(4 * 1024 * 1024, async (store) => {
    await setup(store);
  });
  const elsewhere = join(scratch, "elsewhere");
  mkdirSync(elsewhere, { mode: 0o700 });
  for (const name of Object.values(dead)) plantFile(elsewhere, name);
  symlinkSync(elsewhere, snapshotsFolder);
  const opened = await using(4 * 1024 * 1024, async () => ({
    link: lstatSync(snapshotsFolder).isSymbolicLink(),
    listing: readdirSync(elsewhere).sort(),
  }));
  return { case: "sweep-symlink", ...opened };
}

// P3 128d243b: the staged Snapshot copies that a killed process leaves in the
// snapshots folder, each with the files SQLite keeps beside a database.
const stagedCopies = [`${U5}.sqlite.tmp`, `.restore-${U6}.sqlite`]
  .flatMap((name) =>
    ["", "-wal", "-shm", "-journal"].map((suffix) => `${name}${suffix}`),
  )
  .sort();
const stageLookalikes = [
  `${U5}.sqlite-wal`,
  `${U5}.sqlite.tmp.bak`,
  `${U5}.sqlite.tmp-other`,
  `${U5}0.sqlite.tmp`,
  `${UP.toUpperCase()}.sqlite.tmp`,
  `.restore-${UP.toUpperCase()}.sqlite`,
  `.restore-${U6}.sqlite.bak`,
  `.restore-${U6}.tmp`,
  `restore-${U6}.sqlite`,
  `x.restore-${U6}.sqlite`,
] as const;

// A killed process left every staged copy, with look-alikes among them: only the
// copies go, at open and before the first write, and no row of the Operation log
// changes. Nothing here calls loadManifests, which would sweep them too.
async function sweepStaged() {
  const base = await using(4 * 1024 * 1024, async (store) => {
    const fixture = await setup(store);
    await fixture.create("kept", "kept");
    return createOwnerSnapshot(store, "base", now).id;
  });
  for (const name of [...stagedCopies, ...stageLookalikes])
    plantFile(snapshotsFolder, name);
  mkdirSync(join(snapshotsFolder, "nested"), { mode: 0o700 });
  for (const name of stagedCopies)
    plantFile(join(snapshotsFolder, "nested"), name);
  plantFile(scratch, `.restore-${U6}.sqlite`);
  const before = readdirSync(snapshotsFolder).sort();
  const seqBefore = read("SELECT max(seq) AS seq FROM op_log");
  const log = captureLog();
  let opened: string[];
  try {
    opened = await using(4 * 1024 * 1024, async () =>
      readdirSync(snapshotsFolder).sort(),
    );
  } finally {
    log.stop();
  }
  return {
    case: "sweep-staged",
    removed: before.filter((name) => !opened.includes(name)),
    added: opened.filter((name) => !before.includes(name)),
    kept: opened.filter((name) =>
      (stageLookalikes as readonly string[]).includes(name),
    ),
    real: {
      manifest: opened.includes(`${base}.json`),
      copy: opened.includes(`${base}.sqlite`),
    },
    nested: readdirSync(join(snapshotsFolder, "nested")).sort(),
    beside: existsSync(join(scratch, `.restore-${U6}.sqlite`)),
    seq: {
      before: seqBefore,
      after: read("SELECT max(seq) AS seq FROM op_log"),
    },
    warnings: log.lines.filter((line) => line.startsWith("todo-store:")),
  };
}

// Two strays that cannot be removed, one for each sweep: a directory named like
// a staged copy, and a staged JSON file that its owner cannot unlink. The open
// goes on, says so on stderr, keeps both and removes every other stray.
async function sweepUndeletable() {
  await using(4 * 1024 * 1024, async (store) => {
    await setup(store);
  });
  mkdirSync(snapshotsFolder, { recursive: true, mode: 0o700 });
  const stuckCopy = `${U5}.sqlite.tmp`;
  const stuckJson = `${U6}.json.tmp`;
  const goes = [
    dead.journal,
    `.restore-${U7}.sqlite`,
    `.restore-${U7}.sqlite-wal`,
  ];
  mkdirSync(join(snapshotsFolder, stuckCopy));
  for (const name of [stuckJson, ...goes]) plantFile(snapshotsFolder, name);
  const flagged = join(snapshotsFolder, stuckJson);
  const immutable = spawnSync("/usr/bin/chflags", ["uchg", flagged]).status;
  const seqBefore = read("SELECT max(seq) AS seq FROM op_log");
  const before = readdirSync(snapshotsFolder).sort();
  const log = captureLog();
  let opened: string[];
  try {
    opened = await using(4 * 1024 * 1024, async () =>
      readdirSync(snapshotsFolder).sort(),
    );
  } finally {
    log.stop();
    spawnSync("/usr/bin/chflags", ["nouchg", flagged]);
  }
  return {
    case: "sweep-undeletable",
    immutable,
    removed: before.filter((name) => !opened.includes(name)),
    kept: opened,
    seq: {
      before: seqBefore,
      after: read("SELECT max(seq) AS seq FROM op_log"),
    },
    warnings: log.lines.filter((line) => line.startsWith("todo-store:")),
  };
}

// A second Store is refused at the claim, and the sweep must come after it: the
// first Store's files are never touched by a process that does not own them.
async function sweepOwned() {
  return using(4 * 1024 * 1024, async (store) => {
    await setup(store);
    mkdirSync(snapshotsFolder, { recursive: true, mode: 0o700 });
    for (const name of [dead.journal, dead.staged, ...stagedCopies])
      plantFile(snapshotsFolder, name);
    const second = refused(() =>
      Effect.runSync(
        Effect.scoped(openStore({ path, walByteLimit: 4 * 1024 * 1024 })),
      ),
    );
    return {
      case: "sweep-owned",
      second,
      kept: readdirSync(snapshotsFolder).sort(),
    };
  });
}

// An open with no journal, no migration and nothing Purged: the reads it makes.
async function openReads() {
  const samples: StorageObservation[] = [];
  const opened = await using(
    4 * 1024 * 1024,
    async () => ({
      reads: samples
        .filter(({ operation }) => operation === "read")
        .map(({ stage }) => stage),
      writes: samples
        .filter(({ operation }) => operation === "write")
        .map(({ stage }) => stage),
      snapshotsFolder: existsSync(snapshotsFolder),
      journal: existsSync(journalFile),
    }),
    (sample) => samples.push(sample),
  );
  return { case: "open-reads", ...opened };
}

// Measurement, not a rule: a Purge on a large database, with and without the journal write.
async function populate() {
  const count = Number(extra[0] ?? 8000);
  return using(64 * 1024 * 1024, async (store) => {
    const fixture = await setup(store);
    const text = "d".repeat(1000);
    for (let index = 0; index < count; index++)
      await fixture.create(`bulk-${index}`, `bulk ${index}`, text);
    return { case: "populate", count, database_bytes: statSync(path).size };
  });
}

async function purgeCost() {
  const rounds = Number(extra[0] ?? 3);
  return using(64 * 1024 * 1024, async (store) => {
    const fixture = await setup(store, true);
    const text = "d".repeat(1000);
    const ms: number[] = [];
    for (let index = 0; index < rounds; index++) {
      const id = `victim-${index}`;
      await fixture.create(id, `victim ${index}`, text);
      await fixture.remove(id);
      const purge = await fixture.purge(id);
      if (purge.result.kind !== "purged")
        throw new Error(`Expected a Purge: ${purge.result.kind}`);
      ms.push(purge.ms);
    }
    return {
      case: "purge-cost",
      rounds,
      ms,
      database_bytes: statSync(path).size,
      journal: journalValue(),
    };
  });
}

// Measurement, not a rule: what opening an existing Store costs, open to close.
async function openCost() {
  const opens = Number(extra[0] ?? 5);
  const ms: number[] = [];
  for (let index = 0; index < opens; index++) {
    const started = performance.now();
    await using(64 * 1024 * 1024, async () => undefined);
    ms.push(performance.now() - started);
  }
  return { case: "open-cost", opens, ms };
}

const cases = {
  "wal-order": walOrder,
  "wal-large": walLarge,
  cleanup,
  "open-old": openOld,
  large,
  "purge-journal": purgeJournal,
  "swap-in": swapIn,
  "purge-fault": purgeFault,
  "crash-reopen": crashReopen,
  rollback,
  refuse,
  damaged,
  "open-reads": openReads,
  "sweep-temporaries": sweepTemporaries,
  "sweep-symlink": sweepSymlink,
  "sweep-staged": sweepStaged,
  "sweep-undeletable": sweepUndeletable,
  "sweep-owned": sweepOwned,
  populate,
  "purge-cost": purgeCost,
  "open-cost": openCost,
} as const;
const run = cases[mode as keyof typeof cases];
if (!run) throw new Error(`Unknown case ${mode}`);
console.log(JSON.stringify({ engine: engine.version, ...(await run()) }));

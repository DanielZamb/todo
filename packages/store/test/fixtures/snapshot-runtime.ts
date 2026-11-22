import { Database } from "bun:sqlite";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Instant, ProfileId, TaskId } from "@todo/domain";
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

async function setup(store: Store) {
  const initialized = await initializeOwnerAndProfile(
    store,
    { profile, passphrase },
    now,
  );
  if (initialized.kind !== "initialized")
    throw new Error("Expected scratch Owner");
  const authority = createAuthority(store, { now });
  const session = await authority.signIn(passphrase);
  if (session.kind !== "issued") throw new Error("Expected scratch Session");
  const credential = session.issued.credential;
  return {
    authority,
    async create(id: string, title: string, description?: string) {
      const result = await authority.append({
        credential,
        profile,
        generation: store.readCut(() => null).marker.generation,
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

const cases = {
  "wal-order": walOrder,
  "wal-large": walLarge,
  cleanup,
  "open-old": openOld,
  large,
} as const;
const run = cases[mode as keyof typeof cases];
if (!run) throw new Error(`Unknown case ${mode}`);
console.log(JSON.stringify({ engine: engine.version, ...(await run()) }));

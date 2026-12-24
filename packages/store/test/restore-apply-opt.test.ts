import { Database } from "bun:sqlite";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  Instant,
  ProfileId,
  ProjectId,
  TagId,
  TaskId,
  Version,
} from "@todo/domain";
import { syncFile } from "@todo/private-files";
import { Effect } from "effect";
import { vi } from "vitest";

vi.mock("../src/sqlite/engine.ts", () => ({
  engineSidecarName: "libtodo-sqlite3.dylib",
  loadPackagedEngine: () =>
    Object.freeze({
      version: "3.51.0",
      sourceId: "lease-free-bun-sqlite-mock",
    }),
}));

vi.mock("../src/sqlite/snapshot.ts", async () => {
  const { copyStagedSnapshotLeaseFree } = await import(
    "./fixtures/lease-free-snapshot.ts"
  );
  return { copyStagedSnapshot: copyStagedSnapshotLeaseFree };
});

import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { redactHistory } from "../src/append/redact-history.ts";
import { initializeOwnerAndProfile } from "../src/authority/initialize.ts";
import { openStore, type Store } from "../src/index.ts";
import { createSnapshot } from "../src/snapshots/create.ts";
import {
  readManifest,
  replaceManifest,
  snapshotDirectory,
} from "../src/snapshots/files.ts";
import { SnapshotRefusal } from "../src/snapshots/refusal.ts";
import { restoreSnapshot } from "../src/snapshots/restore.ts";
import * as stageModule from "../src/snapshots/stage.ts";
import { verifySnapshot } from "../src/snapshots/verify.ts";
import type { StorageObservation } from "../src/sqlite/measurements.ts";
import { storageMeasurements } from "../src/sqlite/measurements.ts";
import { checksum } from "../src/sqlite/owner-snapshot.ts";
import { configure } from "../src/sqlite/pragmas.ts";
import { replaceContent } from "../src/sqlite/replace-content.ts";
import { withPurgeWriter, withWriter } from "../src/sqlite/store.ts";

const t0 = Instant.make("2026-11-21T10:11:12.000Z");
const now = () => Date.parse("2026-11-21T10:11:12.000Z");
const passphrase = "restore-apply-opt-passphrase";
const work = ProfileId.make("work");

function withOpenDb<A>(
  dbPath: string,
  run: (store: Store) => A | Promise<A>,
  observe?: (sample: StorageObservation) => void,
): Promise<A> {
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({
          path: dbPath,
          walByteLimit: 16 * 1024 * 1024,
          ...(observe ? { observe } : {}),
        }),
        (store) => Effect.promise(() => Promise.resolve(run(store))),
      ),
    ),
  );
}

function makeTask(opts: {
  id: string;
  title: string;
  description?: string | null;
  project_id?: ProjectId | null;
  tags?: readonly TagId[];
  external_id?: string | null;
  version?: number;
  deleted_at?: Instant | null;
}) {
  return {
    id: TaskId.make(opts.id),
    profile_id: work,
    title: opts.title,
    description: opts.description ?? null,
    project_id: opts.project_id ?? null,
    priority: "P3" as const,
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "manual" as const,
    tags: [...(opts.tags ?? [])],
    ...(opts.external_id !== undefined
      ? { external_id: opts.external_id }
      : {}),
    version: Version.make(opts.version ?? 1),
    status: "open" as const,
    occurrence: null,
    created_at: t0,
    updated_at: t0,
    completed_at: null,
    deleted_at: opts.deleted_at ?? null,
  };
}

function hist(task: ReturnType<typeof makeTask>) {
  const { version: row_version, ...rest } = task;
  return { ...rest, entity_version: 1, row_version };
}

function insertTaskWithOp(
  writer: Parameters<Parameters<typeof withWriter>[1]>[0],
  task: ReturnType<typeof makeTask>,
  project: {
    id: ProjectId;
    profile_id: ProfileId;
    name: string;
    created_at: Instant;
    updated_at: Instant;
  } | null = null,
  tags: readonly { id: TagId; profile_id: ProfileId; name: string }[] = [],
) {
  writer.run(
    "INSERT INTO tasks(id, profile_id, payload) VALUES (?, ?, ?)",
    task.id,
    task.profile_id,
    JSON.stringify(task),
  );
  writer.run(
    "INSERT INTO op_log(actor, actor_kind, actor_label, profile, entity_version, event, from_version, to_version, outcome, reason) VALUES ('a', 'session', NULL, ?, 1, ?, NULL, 1, 'committed', NULL)",
    work,
    JSON.stringify({
      kind: "TaskCreated",
      entity_version: 1,
      occurred_at: t0,
      task: hist(task),
      project,
      tags,
      series: null,
    }),
  );
}

function sidecarsOf(path: string) {
  return ["-wal", "-shm", "-journal"].filter((suffix) =>
    Boolean(lstatSync(path + suffix, { throwIfNoEntry: false })),
  );
}

function stageFilesIn(snapDir: string) {
  return readdirSync(snapDir).filter((n) => n.startsWith(".restore-"));
}

describe("restoreSnapshot & replaceContent optimizations (P1 fae65182)", () => {
  it("uses zero-copy plain-POSIX ATTACH on clean Snapshots (even with #, ?, and spaces in path) with 0 sidecars, identical checksum, and exact wal-order", async () => {
    const scratch = createScratchDirectory("p1-restore-zerocopy-");
    const prepareSpy = vi.spyOn(stageModule, "prepareStage");
    try {
      // Windows allows no "?" in a name.
      const trickyDir = join(
        scratch.path,
        process.platform === "win32" ? "dir #1&v=2 space" : "dir #1?v=2 space",
      );
      mkdirSync(trickyDir, { mode: 0o700 });
      const dbPath = join(trickyDir, "todo.db");
      const observations: StorageObservation[] = [];
      let baseId = "";

      await withOpenDb(
        dbPath,
        async (store) => {
          await initializeOwnerAndProfile(
            store,
            { profile: work, passphrase },
            now,
          );
          withWriter(store, (writer) => {
            for (let i = 0; i < 5; i++) {
              insertTaskWithOp(
                writer,
                makeTask({ id: `t-${i}`, title: `Base ${i}` }),
              );
            }
          });
          const baseSnap = createSnapshot(store, "base", now);
          baseId = baseSnap.id;

          withWriter(store, (writer) => {
            for (let i = 5; i < 8; i++) {
              insertTaskWithOp(
                writer,
                makeTask({ id: `t-${i}`, title: `Extra ${i}` }),
              );
            }
          });

          const snapDir = snapshotDirectory(dbPath);
          const beforeSha = checksum(baseSnap.path);
          expect(sidecarsOf(baseSnap.path)).toEqual([]);

          const dry = restoreSnapshot(store, baseId, { dryRun: true, now });
          expect(dry.dry_run).toBe(true);
          expect(dry.seq_delta).toBe(-3);
          expect(dry.task_counts).toEqual([
            { profile: "work", name: "work", before: 8, after: 5 },
          ]);
          expect(prepareSpy).not.toHaveBeenCalled();
          expect(stageFilesIn(snapDir)).toEqual([]);
          expect(sidecarsOf(baseSnap.path)).toEqual([]);

          observations.length = 0;
          const applied = restoreSnapshot(store, baseId, {
            dryRun: false,
            now,
          });
          expect(applied.dry_run).toBe(false);
          expect(applied.task_counts).toEqual([
            { profile: "work", name: "work", before: 8, after: 5 },
          ]);
          expect(prepareSpy).not.toHaveBeenCalled();
          expect(checksum(baseSnap.path)).toBe(beforeSha);
          expect(sidecarsOf(baseSnap.path)).toEqual([]);
          expect(stageFilesIn(snapDir)).toEqual([]);

          // Verify exact wal-order checkpoint + transaction span sequence
          const writeSpans = observations
            .filter(
              (s) => s.operation === "write" && s.stage.startsWith("wal."),
            )
            .map((s) =>
              s.stage === "wal.checkpoint"
                ? `wal.checkpoint:${s.metadata.mode}:${s.metadata.result}:${s.metadata.backlog_frames}`
                : s.stage,
            );
          expect(writeSpans).toEqual([
            "wal.queue",
            "wal.checkpoint:TRUNCATE:ok:0",
            "wal.begin",
            "wal.body",
            "wal.commit",
            "wal.checkpoint:TRUNCATE:ok:0",
          ]);
        },
        (sample) => observations.push(sample),
      );
    } finally {
      prepareSpy.mockRestore();
      scratch.remove();
    }
  });

  it("falls back to prepareStage on purged IDs, attachment_cleanup, WAL-mode Snapshots, and non-current schema", async () => {
    const scratch = createScratchDirectory("p1-restore-fallback-");
    const prepareSpy = vi.spyOn(stageModule, "prepareStage");
    try {
      // (a) Live purged_tasks + (b) Live attachment_cleanup
      const dbA = join(scratch.path, "a", "todo.db");
      mkdirSync(join(scratch.path, "a"), { mode: 0o700 });
      await withOpenDb(dbA, async (store) => {
        await initializeOwnerAndProfile(
          store,
          { profile: work, passphrase },
          now,
        );
        withWriter(store, (writer) => {
          insertTaskWithOp(writer, makeTask({ id: "t-keep", title: "Keep" }));
          insertTaskWithOp(
            writer,
            makeTask({ id: "t-purge", title: "Purge", deleted_at: t0 }),
          );
        });
        const snap = createSnapshot(store, "pre-purge", now);
        withPurgeWriter(store, ({ writer, redact }) =>
          redact(() => redactHistory(writer, TaskId.make("t-purge"))),
        );
        withWriter(store, (writer) => {
          writer.run(
            "INSERT INTO attachment_cleanup(profile_key, task_key) VALUES ('00', '11')",
          );
        });
        prepareSpy.mockClear();
        const res = restoreSnapshot(store, snap.id, { dryRun: false, now });
        expect(res.dry_run).toBe(false);
        expect(prepareSpy).toHaveBeenCalledTimes(1);
        expect(sidecarsOf(snap.path)).toEqual([]);
      });

      // (c) Source Snapshot having attachment_cleanup > 0 & (d) WAL-mode Snapshot
      const dbB = join(scratch.path, "b", "todo.db");
      mkdirSync(join(scratch.path, "b"), { mode: 0o700 });
      await withOpenDb(dbB, async (store) => {
        await initializeOwnerAndProfile(
          store,
          { profile: work, passphrase },
          now,
        );
        withWriter(store, (writer) => {
          insertTaskWithOp(writer, makeTask({ id: "tb-1", title: "B1" }));
        });
        const snapClean = createSnapshot(store, "clean", now);

        // Make a Snapshot with attachment_cleanup row
        withWriter(store, (writer) => {
          writer.run(
            "INSERT INTO attachment_cleanup(profile_key, task_key) VALUES ('aa', 'bb')",
          );
        });
        const snapWithCleanup = createSnapshot(store, "with-cleanup", now);
        withWriter(store, (writer) => {
          writer.run("DELETE FROM attachment_cleanup");
        });

        prepareSpy.mockClear();
        restoreSnapshot(store, snapWithCleanup.id, { dryRun: false, now });
        expect(prepareSpy).toHaveBeenCalledTimes(1);
        withWriter(store, (writer) => {
          expect(writer.all("SELECT * FROM attachment_cleanup")).toEqual([]);
        });

        // (d) M8-4-PLAT-01: switching snapClean to WAL leaves -wal/-shm sidecars on disk;
        // readManifest and restoreSnapshot now refuse sidecars up front before prepareStage.
        const walDb = new Database(snapClean.path, {
          readwrite: true,
          strict: true,
        });
        let modeAfterSwitch = "";
        try {
          modeAfterSwitch = String(
            walDb.query("PRAGMA journal_mode = WAL;").values()[0]?.[0] ?? "",
          ).toLowerCase();
          walDb.exec(
            "PRAGMA user_version = 10; PRAGMA wal_checkpoint(TRUNCATE);",
          );
        } finally {
          walDb.close(true);
        }
        expect(modeAfterSwitch).toBe("wal");
        // Apple's SQLite keeps the sidecars at close; the Windows one removes them.
        if (!existsSync(`${snapClean.path}-wal`))
          writeFileSync(`${snapClean.path}-wal`, "", { mode: 0o600 });
        syncFile(snapClean.path);
        const dir = snapshotDirectory(dbB);
        expect(() => readManifest(dir, snapClean.id)).toThrow(SnapshotRefusal);

        prepareSpy.mockClear();
        expect(() =>
          restoreSnapshot(store, snapClean.id, { dryRun: false, now }),
        ).toThrow("Snapshot has unexpected SQLite sidecars");
        expect(prepareSpy).not.toHaveBeenCalled();

        // (e) Non-current schema version returns facts: null in verifySnapshot
        const snapV9 = createSnapshot(store, "v9-cand", now);
        const rawV9 = new Database(snapV9.path, {
          readwrite: true,
          strict: true,
        });
        try {
          rawV9.exec("PRAGMA user_version = 9;");
        } finally {
          rawV9.close(true);
        }
        const mV9 = readManifest(dir, snapV9.id);
        replaceManifest(mV9.manifest, {
          ...mV9.value,
          schema_version: 9,
          sha256: checksum(snapV9.path),
          size: statSync(snapV9.path).size,
        });
        const verifiedV9 = verifySnapshot(readManifest(dir, snapV9.id).value);
        expect(verifiedV9.version).toBe(9);
        expect(verifiedV9.cleanupCount).toBeNull();
        expect(verifiedV9.facts).toBeNull();
      });
    } finally {
      prepareSpy.mockRestore();
      scratch.remove();
    }
  });

  it("handles bidirectional UNIQUE swaps on tasks.external_id, projects(profile_id, name), and tags(profile_id, name)", async () => {
    const scratch = createScratchDirectory("p1-restore-unique-swap-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      const p1 = {
        id: ProjectId.make("p1"),
        profile_id: work,
        name: "Alpha",
        created_at: t0,
        updated_at: t0,
      };
      const p2 = {
        id: ProjectId.make("p2"),
        profile_id: work,
        name: "Beta",
        created_at: t0,
        updated_at: t0,
      };
      const g1 = { id: TagId.make("g1"), profile_id: work, name: "urgent" };
      const g2 = { id: TagId.make("g2"), profile_id: work, name: "later" };

      await withOpenDb(dbPath, async (store) => {
        await initializeOwnerAndProfile(
          store,
          { profile: work, passphrase },
          now,
        );
        withWriter(store, (writer) => {
          for (const p of [p1, p2]) {
            writer.run(
              "INSERT INTO projects(id, profile_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
              p.id,
              p.profile_id,
              p.name,
              p.created_at,
              p.updated_at,
            );
          }
          for (const g of [g1, g2]) {
            writer.run(
              "INSERT INTO tags(id, profile_id, name) VALUES (?, ?, ?)",
              g.id,
              g.profile_id,
              g.name,
            );
          }
          insertTaskWithOp(
            writer,
            makeTask({
              id: "tk1",
              title: "One",
              external_id: "ext-1",
              project_id: p1.id,
              tags: [g1.id],
            }),
            p1,
            [g1],
          );
          insertTaskWithOp(
            writer,
            makeTask({
              id: "tk2",
              title: "Two",
              external_id: "ext-2",
              project_id: p2.id,
              tags: [g2.id],
            }),
            p2,
            [g2],
          );
          insertTaskWithOp(
            writer,
            makeTask({
              id: "tk3",
              title: "Three",
              external_id: "ext-reused",
            }),
          );
        });

        const snapStateA = createSnapshot(store, "state-a", now);

        // Mutate live DB to swap names & external_ids and reassign ext-reused
        withWriter(store, (writer) => {
          writer.run("UPDATE projects SET name = 'TempP' WHERE id = 'p1'");
          writer.run("UPDATE projects SET name = 'Alpha' WHERE id = 'p2'");
          writer.run("UPDATE projects SET name = 'Beta' WHERE id = 'p1'");

          writer.run("UPDATE tags SET name = 'tempG' WHERE id = 'g1'");
          writer.run("UPDATE tags SET name = 'urgent' WHERE id = 'g2'");
          writer.run("UPDATE tags SET name = 'later' WHERE id = 'g1'");

          const sw1 = makeTask({
            id: "tk1",
            title: "One-Swapped",
            external_id: "ext-2",
            project_id: p2.id,
            tags: [g2.id],
            version: 2,
          });
          const sw2 = makeTask({
            id: "tk2",
            title: "Two-Swapped",
            external_id: "ext-1",
            project_id: p1.id,
            tags: [g1.id],
            version: 2,
          });
          writer.run(
            "UPDATE tasks SET payload = ? WHERE id = 'tk1'",
            JSON.stringify(
              makeTask({
                id: "tk1",
                title: "Tmp",
                external_id: "ext-tmp",
                version: 2,
              }),
            ),
          );
          writer.run(
            "UPDATE tasks SET payload = ? WHERE id = 'tk2'",
            JSON.stringify(sw2),
          );
          writer.run(
            "UPDATE tasks SET payload = ? WHERE id = 'tk1'",
            JSON.stringify(sw1),
          );
          writer.run("DELETE FROM tasks WHERE id = 'tk3'");
          insertTaskWithOp(
            writer,
            makeTask({
              id: "tk4",
              title: "Four",
              external_id: "ext-reused",
            }),
          );
        });

        const snapStateB = createSnapshot(store, "state-b", now);

        // Restore State A (swapping ext-1<->ext-2, Alpha<->Beta, urgent<->later, tk4->tk3)
        restoreSnapshot(store, snapStateA.id, { dryRun: false, now });
        withWriter(store, (writer) => {
          expect(
            writer.all("SELECT id, name FROM projects ORDER BY id"),
          ).toEqual([
            { id: "p1", name: "Alpha" },
            { id: "p2", name: "Beta" },
          ]);
          expect(writer.all("SELECT id, name FROM tags ORDER BY id")).toEqual([
            { id: "g1", name: "urgent" },
            { id: "g2", name: "later" },
          ]);
          expect(
            writer.all(
              "SELECT id, json_extract(payload, '$.external_id') AS ext FROM tasks ORDER BY id",
            ),
          ).toEqual([
            { id: "tk1", ext: "ext-1" },
            { id: "tk2", ext: "ext-2" },
            { id: "tk3", ext: "ext-reused" },
          ]);
        });

        // Swap back to State B cleanly
        restoreSnapshot(store, snapStateB.id, { dryRun: false, now });
        withWriter(store, (writer) => {
          expect(
            writer.all("SELECT id, name FROM projects ORDER BY id"),
          ).toEqual([
            { id: "p1", name: "Beta" },
            { id: "p2", name: "Alpha" },
          ]);
          expect(writer.all("SELECT id, name FROM tags ORDER BY id")).toEqual([
            { id: "g1", name: "later" },
            { id: "g2", name: "urgent" },
          ]);
          expect(
            writer.all(
              "SELECT id, json_extract(payload, '$.external_id') AS ext FROM tasks ORDER BY id",
            ),
          ).toEqual([
            { id: "tk1", ext: "ext-2" },
            { id: "tk2", ext: "ext-1" },
            { id: "tk4", ext: "ext-reused" },
          ]);
        });
      });
    } finally {
      scratch.remove();
    }
  });

  it("repairs a mid-log mutated/redacted op_log row in-place with minimal WAL and preserves wal-large > 128 KiB", async () => {
    const scratch = createScratchDirectory("p1-restore-mid-wallarge-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      const padding = "p".repeat(600);
      let snap300Id = "";

      await withOpenDb(dbPath, async (store) => {
        await initializeOwnerAndProfile(
          store,
          { profile: work, passphrase },
          now,
        );
        withWriter(store, (writer) => {
          for (let i = 0; i < 300; i++) {
            insertTaskWithOp(
              writer,
              makeTask({
                id: `tk-${String(i).padStart(4, "0")}`,
                title: `Task ${i}`,
                description: padding,
              }),
            );
          }
        });
        snap300Id = createSnapshot(store, "s300", now).id;

        // 1) wal-large: add 40 Tasks -> restore s300 -> must exceed 128 KiB
        withWriter(store, (writer) => {
          for (let i = 300; i < 340; i++) {
            insertTaskWithOp(
              writer,
              makeTask({
                id: `tk-${String(i).padStart(4, "0")}`,
                title: `Extra ${i}`,
                description: padding,
              }),
            );
          }
        });
        const largeRes = restoreSnapshot(store, snap300Id, {
          dryRun: false,
          now,
        });
        expect(largeRes.wal_peak_bytes).toBeGreaterThan(128 * 1024);

        // 2) mid-log diff update: redact an early row locally (and clear purged_tasks for test)
        //    so live seq 6 has TaskHistoryRedacted while seq 7..301 match snap300.
        withPurgeWriter(store, ({ writer, redact }) =>
          redact(() => redactHistory(writer, TaskId.make("tk-0005"))),
        );
        withWriter(store, (writer) => {
          writer.run("DELETE FROM purged_tasks WHERE id = 'tk-0005'");
        });

        const midRes = restoreSnapshot(store, snap300Id, {
          dryRun: false,
          now,
        });
        expect(midRes.wal_peak_bytes).toBeLessThan(128 * 1024);
        withWriter(store, (writer) => {
          const row = writer.all(
            "SELECT json_extract(event, '$.kind') AS kind, json_extract(event, '$.task.id') AS tid FROM op_log WHERE seq = 7",
          )[0] as { kind: string; tid: string };
          expect(row).toEqual({ kind: "TaskCreated", tid: "tk-0005" });
          expect(writer.all("SELECT count(*) AS n FROM tasks")[0]).toEqual({
            n: 300,
          });
        });
      });
    } finally {
      scratch.remove();
    }
  });

  it("restores prior PRAGMA cache_size and PRAGMA temp_store on both success and rolled-back failure", async () => {
    const scratch = createScratchDirectory("p1-restore-pragmas-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      let stagePathGood = "";

      await withOpenDb(dbPath, async (store) => {
        await initializeOwnerAndProfile(
          store,
          { profile: work, passphrase },
          now,
        );
        withWriter(store, (writer) => {
          insertTaskWithOp(writer, makeTask({ id: "t1", title: "T1" }));
        });
        stagePathGood = createSnapshot(store, "good", now).path;
      });

      const db = new Database(dbPath, { readwrite: true, strict: true });
      try {
        configure(db, "writer");
        db.exec("PRAGMA cache_size = -4096; PRAGMA temp_store = 1;");
        const mm = storageMeasurements({
          version: "3.51.0",
          sourceId: "lease-free-bun-sqlite-mock",
        });
        // Enable domain write guard on raw connection
        (
          db as Database & { function(name: string, fn: () => number): void }
        ).function("domain_write_allowed", () => 1);

        // Success case restores custom pragmas
        mm.operation(() =>
          replaceContent(db, mm, {
            stage: stagePathGood,
            snapshot: "good",
            generation: "gen-1",
            occurred_at: t0,
          }),
        );
        expect(db.query("PRAGMA cache_size").values()[0]?.[0]).toBe(-4096);
        expect(db.query("PRAGMA temp_store").values()[0]?.[0]).toBe(1);

        // Rolled-back schema-mismatch failure STILL restores custom pragmas & detaches
        const badStage = join(scratch.path, "bad-schema.sqlite");
        const badDb = new Database(badStage, {
          readwrite: true,
          create: true,
          strict: true,
        });
        try {
          badDb.exec("CREATE TABLE only_one (id TEXT PRIMARY KEY) STRICT;");
        } finally {
          badDb.close(true);
        }
        expect(() =>
          mm.operation(() =>
            replaceContent(db, mm, {
              stage: badStage,
              snapshot: "bad",
              generation: "gen-2",
              occurred_at: t0,
            }),
          ),
        ).toThrow(SnapshotRefusal);
        expect(db.query("PRAGMA cache_size").values()[0]?.[0]).toBe(-4096);
        expect(db.query("PRAGMA temp_store").values()[0]?.[0]).toBe(1);
        expect(
          db
            .query<{ name: string }, []>("PRAGMA database_list")
            .all()
            .some((r) => r.name === "restore_source"),
        ).toBe(false);
      } finally {
        db.close(true);
      }
    } finally {
      scratch.remove();
    }
  });
});

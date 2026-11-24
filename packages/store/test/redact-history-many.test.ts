import { Database } from "bun:sqlite";
import { cpSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  Instant,
  legacySeriesPrefix,
  ProfileId,
  ProjectId,
  Recurrence,
  Series,
  SeriesId,
  TagId,
  TaskId,
  Version,
} from "@todo/domain";
import { Effect, Schema } from "effect";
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
import {
  insertPurgedTasks,
  redactHistory,
  redactHistoryMany,
} from "../src/append/redact-history.ts";
import { queueTaskCleanup } from "../src/attachments/purge-cleanup.ts";
import { initializeOwnerAndProfile } from "../src/authority/initialize.ts";
import { openStore, type Store } from "../src/index.ts";
import { createSnapshot } from "../src/snapshots/create.ts";
import { readManifest, snapshotDirectory } from "../src/snapshots/files.ts";
import { writeJournal } from "../src/snapshots/journal.ts";
import {
  prepareStage,
  removeStage,
  stagePath,
} from "../src/snapshots/stage.ts";
import {
  attachmentFilesOf,
  withPurgeWriter,
  withWriter,
} from "../src/sqlite/store.ts";

const t0 = Instant.make("2026-11-21T10:11:12.000Z");
const now = () => Date.parse("2026-11-21T10:11:12.000Z");
const passphrase = "redact-many-test-passphrase";
const work = ProfileId.make("work");

function withOpenDb<A>(
  dbPath: string,
  run: (store: Store) => A | Promise<A>,
): Promise<A> {
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({ path: dbPath, walByteLimit: 16 * 1024 * 1024 }),
        (store) => Effect.promise(() => Promise.resolve(run(store))),
      ),
    ),
  );
}

function makeTask(opts: {
  id: string;
  title: string;
  project_id?: ProjectId | null;
  tags?: readonly TagId[];
  version?: number;
  deleted_at?: Instant | null;
  occurrence?: { id: string; series_id: SeriesId; date: string } | null;
  attachments?: readonly {
    id: string;
    kind: "image";
    path: string;
    name: string;
    added_at: Instant;
  }[];
}) {
  return {
    id: TaskId.make(opts.id),
    profile_id: work,
    title: opts.title,
    description: `Body for ${opts.id}`,
    project_id: opts.project_id ?? null,
    priority: "P3" as const,
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "manual" as const,
    tags: [...(opts.tags ?? [])],
    version: Version.make(opts.version ?? 1),
    status: "open" as const,
    occurrence: opts.occurrence ?? null,
    ...(opts.attachments ? { attachments: opts.attachments } : {}),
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

function dumpNineTables(dbPath: string) {
  const db = new Database(dbPath, { readonly: true, strict: true });
  try {
    const q = <T>(sql: string) => db.query(sql).all() as T[];
    return {
      op_log: q<{ event: string }>(
        "SELECT seq, actor, actor_kind, actor_label, profile, entity_version, event, from_version, to_version, outcome, reason FROM op_log ORDER BY seq",
      ),
      tasks: q<{ id: string }>(
        "SELECT id, profile_id, payload FROM tasks ORDER BY id",
      ),
      task_dependencies: q<Record<string, unknown>>(
        "SELECT profile_id, dependent_id, blocker_id FROM task_dependencies ORDER BY profile_id, dependent_id, blocker_id",
      ),
      series: q<{ id: string }>(
        "SELECT id, profile_id, payload FROM series ORDER BY id",
      ),
      projects: q<{ id: string }>(
        "SELECT id, profile_id, name, created_at, updated_at FROM projects ORDER BY id",
      ),
      tags: q<{ id: string }>(
        "SELECT id, profile_id, name FROM tags ORDER BY id",
      ),
      purged_tasks: q<{ id: string }>(
        "SELECT id FROM purged_tasks ORDER BY id",
      ),
      task_history: q<Record<string, unknown>>(
        "SELECT profile, task_id, seq FROM task_history ORDER BY profile, task_id, seq",
      ),
      attachment_cleanup: q<Record<string, unknown>>(
        "SELECT profile_key, task_key FROM attachment_cleanup ORDER BY profile_key, task_key",
      ),
    };
  } finally {
    db.close(true);
  }
}

async function seedEquivalenceDb(dbPath: string) {
  const sharedProj = {
    id: ProjectId.make("proj-shared"),
    profile_id: work,
    name: "Shared",
    created_at: t0,
    updated_at: t0,
  };
  const exclProj = {
    id: ProjectId.make("proj-excl"),
    profile_id: work,
    name: "Exclusive",
    created_at: t0,
    updated_at: t0,
  };
  const sharedTag = {
    id: TagId.make("tag-shared"),
    profile_id: work,
    name: "s",
  };
  const exclTag = { id: TagId.make("tag-excl"), profile_id: work, name: "e" };
  const exclSeries = Schema.decodeUnknownSync(Series)({
    id: SeriesId.make("series-excl"),
    profile_id: work,
    entity_version: 1,
    row_version: 1,
    recurrence: Schema.decodeUnknownSync(Recurrence)({
      dtstart: { kind: "date", date: "2026-11-21" },
      rrule: "FREQ=DAILY;COUNT=3",
      exdate: [],
    }),
    task: {
      title: "Excl series",
      description: null,
      project_id: exclProj.id,
      priority: "P3",
      scheduled_at: null,
      due_at: null,
      energy: null,
      estimate_min: null,
      source: "manual",
      tags: [exclTag.id],
    },
    created_at: t0,
    updated_at: t0,
    deleted_at: null,
  });
  const survivorLegacyId = SeriesId.make(`${legacySeriesPrefix}survivor`);
  const survivorLegacy = Schema.decodeUnknownSync(Series)({
    id: survivorLegacyId,
    profile_id: work,
    entity_version: 1,
    row_version: 1,
    recurrence: Schema.decodeUnknownSync(Recurrence)({
      dtstart: { kind: "date", date: "2026-11-21" },
      rrule: "FREQ=WEEKLY;COUNT=2",
      exdate: [],
    }),
    task: {
      title: "Origin survivor",
      description: null,
      project_id: sharedProj.id,
      priority: "P3",
      scheduled_at: null,
      due_at: null,
      energy: null,
      estimate_min: null,
      source: "manual",
      tags: [sharedTag.id],
    },
    created_at: t0,
    updated_at: t0,
    deleted_at: null,
  });

  await withOpenDb(dbPath, async (store) => {
    await initializeOwnerAndProfile(store, { profile: work, passphrase }, now);
    withWriter(store, (writer) => {
      const insertOp = (
        event: unknown,
        outcome: "committed" | "rejected" = "committed",
        fromVer: number | null = null,
        toVer: number | null = null,
      ) =>
        writer.run(
          "INSERT INTO op_log(actor, actor_kind, actor_label, profile, entity_version, event, from_version, to_version, outcome, reason) VALUES ('a', 'session', NULL, ?, 1, ?, ?, ?, ?, ?)",
          work,
          JSON.stringify(event),
          fromVer,
          toVer,
          outcome,
          outcome === "rejected" ? "conflict" : null,
        );

      for (const p of [sharedProj, exclProj]) {
        writer.run(
          "INSERT INTO projects(id, profile_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
          p.id,
          p.profile_id,
          p.name,
          p.created_at,
          p.updated_at,
        );
      }
      for (const t of [sharedTag, exclTag]) {
        writer.run(
          "INSERT INTO tags(id, profile_id, name) VALUES (?, ?, ?)",
          t.id,
          t.profile_id,
          t.name,
        );
      }
      for (const s of [exclSeries, survivorLegacy]) {
        writer.run(
          "INSERT INTO series(id, profile_id, payload) VALUES (?, ?, ?)",
          s.id,
          s.profile_id,
          JSON.stringify(s),
        );
      }

      const survivor = makeTask({
        id: "survivor",
        title: "Keep me",
        project_id: sharedProj.id,
        tags: [sharedTag.id],
      });
      const t1 = makeTask({
        id: "t1",
        title: "Purge 1",
        project_id: exclProj.id,
        tags: [exclTag.id],
        occurrence: {
          id: "o1",
          series_id: survivorLegacyId,
          date: "2026-11-22",
        },
        attachments: [
          {
            id: "a1",
            kind: "image",
            path: `/attachments/${work}/t1/p.png`,
            name: "p.png",
            added_at: t0,
          },
        ],
      });
      const t2 = makeTask({
        id: "t2",
        title: "Purge 2",
        project_id: exclProj.id,
        tags: [exclTag.id, sharedTag.id],
        occurrence: { id: "o2", series_id: exclSeries.id, date: "2026-11-23" },
      });
      const t3 = makeTask({
        id: "t3",
        title: "Purge 3",
        project_id: sharedProj.id,
        tags: [],
      });

      for (const [task, series] of [
        [survivor, survivorLegacy],
        [t1, null],
        [t2, exclSeries],
        [t3, null],
      ] as const) {
        writer.run(
          "INSERT INTO tasks(id, profile_id, payload) VALUES (?, ?, ?)",
          task.id,
          work,
          JSON.stringify(task),
        );
        insertOp(
          {
            kind: "TaskCreated",
            entity_version: 1,
            occurred_at: t0,
            task: hist(task),
            project:
              task.project_id === exclProj.id
                ? exclProj
                : task.project_id === sharedProj.id
                  ? sharedProj
                  : null,
            tags: task.tags.map((id) =>
              id === exclTag.id ? exclTag : sharedTag,
            ),
            series,
          },
          "committed",
          null,
          1,
        );
      }

      // Dependency edge t1 -> survivor and t2 -> t1
      writer.run(
        "INSERT INTO task_dependencies(profile_id, dependent_id, blocker_id) VALUES (?, ?, ?)",
        work,
        t1.id,
        survivor.id,
      );
      writer.run(
        "INSERT INTO task_dependencies(profile_id, dependent_id, blocker_id) VALUES (?, ?, ?)",
        work,
        t2.id,
        t1.id,
      );
      insertOp(
        {
          kind: "DependencyAdded",
          entity_version: 1,
          occurred_at: t0,
          dependent_id: t2.id,
          blocker_id: t1.id,
          from_version: 1,
          to_version: 2,
        },
        "committed",
        1,
        2,
      );
      // Rejection mentioning t2 via path and HistoricalTask (with survivor) in received
      insertOp(
        {
          kind: "TaskAttemptRejected",
          entity_version: 1,
          occurred_at: t0,
          attempted_kind: "TaskEdited",
          task_id: null,
          violations: [
            {
              field: "blocker",
              code: "cycle",
              received: { path: [t2.id, survivor.id], snapshot: hist(t2) },
            },
          ],
        },
        "rejected",
        1,
        null,
      );
      // Rejection mentioning t1 via HistoricalTask in violations
      insertOp(
        {
          kind: "TaskAttemptRejected",
          entity_version: 1,
          occurred_at: t0,
          attempted_kind: "TaskEdited",
          task_id: t1.id,
          violations: [
            {
              field: "title",
              code: "conflict",
              received: { task: hist(t1) },
            },
          ],
        },
        "rejected",
        1,
        null,
      );
      insertOp(
        {
          kind: "ReminderFired",
          entity_version: 1,
          occurred_at: t0,
          task_id: t3.id,
          due_at: t0,
          task_version: 1,
          title: "Reminder t3",
        },
        "committed",
        null,
        null,
      );
    });
  });
}

describe("redactHistoryMany (P1 c1432bc8)", () => {
  it("matches sequential redactHistory byte-for-byte across all 9 tables, isolates per-row task_ids, and preserves callback order", async () => {
    const scratch = createScratchDirectory("p1-redact-eq-");
    try {
      const seqPath = join(scratch.path, "seq.db");
      const batchPath = join(scratch.path, "batch.db");
      await seedEquivalenceDb(seqPath);
      cpSync(seqPath, batchPath);

      const batchOrder = [
        TaskId.make("t2"),
        TaskId.make("t1"),
        TaskId.make("t3"),
        TaskId.make("t2"), // duplicate preserves first-seen order
        TaskId.make("missing-id"),
      ];
      const seqQueued: string[] = [];
      const batchQueued: string[] = [];

      const seqChanged = await withOpenDb(seqPath, (store) => {
        const files = attachmentFilesOf(store);
        return withPurgeWriter(store, ({ writer, redact }) =>
          redact(() => {
            let any = false;
            for (const id of batchOrder) {
              if (
                redactHistory(writer, id, (row) => {
                  seqQueued.push(`${row.id}:${row.row_version}`);
                  queueTaskCleanup(writer, files, row);
                })
              )
                any = true;
            }
            return any;
          }),
        );
      });

      const batchChanged = await withOpenDb(batchPath, (store) => {
        const files = attachmentFilesOf(store);
        return withPurgeWriter(store, ({ writer, redact }) =>
          redact(() =>
            redactHistoryMany(writer, batchOrder, (row) => {
              batchQueued.push(`${row.id}:${row.row_version}`);
              queueTaskCleanup(writer, files, row);
            }),
          ),
        );
      });

      expect(batchChanged).toBe(seqChanged);
      expect(batchChanged).toBe(true);
      expect(batchQueued).toEqual(seqQueued);

      const seqDump = dumpNineTables(seqPath);
      const batchDump = dumpNineTables(batchPath);
      expect(batchDump).toEqual(seqDump);

      // L3 concernsTarget check: t1 & t2 shared proj-excl & tag-excl, yet t1's
      // TaskCreated row must ONLY name t1 (never co-purged t2), and t2's ONLY t2.
      const events = batchDump.op_log.map(
        (r) =>
          JSON.parse(r.event) as {
            kind: string;
            original_kind?: string;
            task_ids?: string[];
          },
      );
      const t1Created = events.find(
        (e) =>
          e.kind === "TaskHistoryRedacted" &&
          e.original_kind === "TaskCreated" &&
          e.task_ids?.includes("t1"),
      );
      const t2Created = events.find(
        (e) =>
          e.kind === "TaskHistoryRedacted" &&
          e.original_kind === "TaskCreated" &&
          e.task_ids?.includes("t2"),
      );
      expect(t1Created?.task_ids).toEqual(["t1"]);
      expect(t2Created?.task_ids).toEqual(["t2"]);
      // Shared survivor legacy series kept (M12), exclusive series erased, shared project kept.
      expect(batchDump.series.map((r) => r.id)).toEqual([
        `${legacySeriesPrefix}survivor`,
      ]);
      expect(batchDump.projects.map((r) => r.id)).toEqual(["proj-shared"]);
      expect(batchDump.tags.map((r) => r.id)).toEqual(["tag-shared"]);
    } finally {
      scratch.remove();
    }
  });

  it("tracks per-id changedForId accurately and returns false on empty or already-redacted sets", async () => {
    const scratch = createScratchDirectory("p1-redact-changed-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      await seedEquivalenceDb(dbPath);

      // Purge t1, then simulate a stage/reconcile DB lacking t1 in purged_tasks while t1 is already redacted
      await withOpenDb(dbPath, (store) => {
        withPurgeWriter(store, ({ writer, redact }) =>
          redact(() => redactHistory(writer, TaskId.make("t1"))),
        );
        withWriter(store, (writer) => {
          writer.run("DELETE FROM purged_tasks WHERE id = 't1'");
        });
        withPurgeWriter(store, ({ writer, redact }) =>
          redact(() => {
            expect(redactHistoryMany(writer, [])).toBe(false);
            expect(
              redactHistoryMany(writer, [
                TaskId.make("t1"),
                TaskId.make("nonexistent"),
              ]),
            ).toBe(false);
            expect(
              redactHistoryMany(writer, [
                TaskId.make("t1"),
                TaskId.make("t3"),
                TaskId.make("nonexistent"),
              ]),
            ).toBe(true);
          }),
        );
      });

      // Also verify multi-target mentions in a single TaskAttemptRejected record all targets in order
      const multiScratch = createScratchDirectory("p1-redact-multi-mention-");
      try {
        const multiPath = join(multiScratch.path, "todo.db");
        await seedEquivalenceDb(multiPath);
        await withOpenDb(multiPath, async (store) => {
          withWriter(store, (writer) => {
            writer.run(
              "INSERT INTO op_log(actor, actor_kind, actor_label, profile, entity_version, event, from_version, to_version, outcome, reason) VALUES ('a', 'session', NULL, ?, 1, ?, 1, NULL, 'rejected', 'conflict')",
              work,
              JSON.stringify({
                kind: "TaskAttemptRejected",
                entity_version: 1,
                occurred_at: t0,
                attempted_kind: "TaskEdited",
                task_id: null,
                violations: [
                  {
                    field: "blocker",
                    code: "cycle",
                    received: {
                      path: ["t1", "t3"],
                      snapshot: hist(makeTask({ id: "t2", title: "Purge 2" })),
                    },
                  },
                ],
              }),
            );
          });
          withPurgeWriter(store, ({ writer, redact }) => {
            redact(() =>
              redactHistoryMany(writer, [
                TaskId.make("t3"),
                TaskId.make("t1"),
                TaskId.make("t2"),
              ]),
            );
          });
        });
        const dump = dumpNineTables(multiPath);
        const lastEvent = JSON.parse(dump.op_log.at(-1)?.event ?? "{}") as {
          kind: string;
          task_ids?: string[];
        };
        expect(lastEvent.kind).toBe("TaskHistoryRedacted");
        expect(lastEvent.task_ids).toEqual(["t3", "t1", "t2"]);
      } finally {
        multiScratch.remove();
      }

      const purged = dumpNineTables(dbPath).purged_tasks.map((r) => r.id);
      // t1 was NOT re-added to purged_tasks because nothing changed for t1; only t3 changed.
      expect(purged).toEqual(["t3"]);
    } finally {
      scratch.remove();
    }
  });

  it("chunks > 400 IDs cleanly across redactHistoryMany, prepareStage, insertPurgedTasks, and reconcilePurgedIds", async () => {
    const scratch = createScratchDirectory("p1-redact-chunk-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      const count = 450;
      const targetIds: TaskId[] = [];
      let snapId = "";

      await withOpenDb(dbPath, async (store) => {
        await initializeOwnerAndProfile(
          store,
          { profile: work, passphrase },
          now,
        );
        withWriter(store, (writer) => {
          for (let i = 0; i < count; i++) {
            const id = TaskId.make(`bulk-${String(i).padStart(4, "0")}`);
            targetIds.push(id);
            const task = makeTask({ id, title: `Task ${i}` });
            writer.run(
              "INSERT INTO tasks(id, profile_id, payload) VALUES (?, ?, ?)",
              task.id,
              work,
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
                project: null,
                tags: [],
                series: null,
              }),
            );
            const prev = targetIds[i - 1];
            if (i > 0 && prev !== undefined) {
              writer.run(
                "INSERT INTO task_dependencies(profile_id, dependent_id, blocker_id) VALUES (?, ?, ?)",
                work,
                id,
                prev,
              );
            }
          }
        });
        snapId = createSnapshot(store, "snap-450", now).id;

        // 1) prepareStage with 450 purged IDs
        const dir = snapshotDirectory(dbPath);
        const manifest = readManifest(dir, snapId).value;
        const st = stagePath(dir);
        try {
          const res = prepareStage({
            source: manifest.path,
            stage: st,
            purged: targetIds,
            cleanup: [],
            files: attachmentFilesOf(store),
          });
          expect(res.changed).toBe(true);
        } finally {
          removeStage(st);
        }
      });

      // 2) openStore reconcilePurgedIds with 450 IDs in purged.json
      writeJournal(join(scratch.path, "snapshots"), targetIds);
      await withOpenDb(dbPath, (store) => {
        const rows = withPurgeWriter(store, ({ writer }) => {
          expect(insertPurgedTasks(writer, targetIds)).toBe(0);
          const countOf = (table: string) =>
            (
              writer.all(`SELECT count(*) AS n FROM ${table}`)[0] as {
                n: number;
              }
            ).n;
          return {
            tasks: countOf("tasks"),
            deps: countOf("task_dependencies"),
            purged: countOf("purged_tasks"),
          };
        });
        expect(rows).toEqual({ tasks: 0, deps: 0, purged: 450 });
      });
    } finally {
      scratch.remove();
    }
  });

  it("handles task-only deletion (0 op_log changes) and initializes legacy seriesIds strictly from op_log (M12)", async () => {
    const scratch = createScratchDirectory("p1-redact-m3m4-");
    try {
      const seqPath = join(scratch.path, "seq.db");
      const batchPath = join(scratch.path, "batch.db");
      for (const path of [seqPath, batchPath]) {
        await withOpenDb(path, async (store) => {
          await initializeOwnerAndProfile(
            store,
            { profile: work, passphrase },
            now,
          );
          withWriter(store, (writer) => {
            // Bare tasks row with no op_log entry mentioning it (kills M4 if SELECT-before-DELETE missing)
            const ghost = makeTask({ id: "ghost-task", title: "Ghost" });
            writer.run(
              "INSERT INTO tasks(id, profile_id, payload) VALUES (?, ?, ?)",
              ghost.id,
              work,
              JSON.stringify(ghost),
            );
            // Unreferenced legacy-series row in series table absent from op_log (kills M3 if blindly seeded)
            const orphanSeries = Schema.decodeUnknownSync(Series)({
              id: SeriesId.make(`${legacySeriesPrefix}ghost-task`),
              profile_id: work,
              entity_version: 1,
              row_version: 1,
              recurrence: Schema.decodeUnknownSync(Recurrence)({
                dtstart: { kind: "date", date: "2026-11-21" },
                rrule: "FREQ=DAILY;COUNT=2",
                exdate: [],
              }),
              task: {
                title: "Orphan",
                description: null,
                project_id: null,
                priority: "P3",
                scheduled_at: null,
                due_at: null,
                energy: null,
                estimate_min: null,
                source: "manual",
                tags: [],
              },
              created_at: t0,
              updated_at: t0,
              deleted_at: null,
            });
            writer.run(
              "INSERT INTO series(id, profile_id, payload) VALUES (?, ?, ?)",
              orphanSeries.id,
              work,
              JSON.stringify(orphanSeries),
            );
          });
        });
      }

      const ghostId = TaskId.make("ghost-task");
      const seqChanged = await withOpenDb(seqPath, (store) =>
        withPurgeWriter(store, ({ writer, redact }) =>
          redact(() => redactHistory(writer, ghostId)),
        ),
      );
      const batchChanged = await withOpenDb(batchPath, (store) =>
        withPurgeWriter(store, ({ writer, redact }) =>
          redact(() => redactHistoryMany(writer, [ghostId])),
        ),
      );

      expect(batchChanged).toBe(true);
      expect(seqChanged).toBe(true);
      expect(dumpNineTables(batchPath)).toEqual(dumpNineTables(seqPath));
      expect(dumpNineTables(batchPath).purged_tasks).toEqual([
        { id: "ghost-task" },
      ]);
      expect(dumpNineTables(batchPath).series).toHaveLength(1);
    } finally {
      scratch.remove();
    }
  });
});

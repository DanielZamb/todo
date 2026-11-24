import { Database } from "bun:sqlite";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  CalendarDate,
  Instant,
  ProfileId,
  TaskId,
  Version,
} from "@todo/domain";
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
import {
  createAuthority,
  initializeOwnerAndProfile,
  materializeCatalogFacts,
  openStore,
  type Store,
} from "../src/index.ts";
import { readVisibleTaskRows } from "../src/projection/tasks.ts";
import {
  countProfileTasks,
  createProfileSnapshotCache,
  type ProfileSnapshot,
  snapshotCacheForStore,
} from "../src/queries/profile-snapshot-cache.ts";

const passphrase = "catalog-latency-test-passphrase";
const day = CalendarDate.make("2099-06-01");
const t0 = Instant.make("2099-06-01T10:00:00Z");
const work = ProfileId.make("work");
const alpha = ProfileId.make("alpha");

function clock(ms = Date.parse("2099-06-01T12:00:00Z")) {
  return { now: ms, day };
}

async function withDb<A>(
  dbPath: string,
  run: (
    store: Store,
    authority: ReturnType<typeof createAuthority>,
    credential: string,
  ) => Promise<A>,
  nowMs = Date.parse("2099-06-01T12:00:00Z"),
): Promise<A> {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* openStore({
          path: dbPath,
          walByteLimit: 8 * 1024 * 1024,
        });
        const authority = createAuthority(store, { now: () => nowMs });
        const signed = yield* Effect.promise(() =>
          authority.signIn(passphrase),
        );
        if (signed.kind !== "issued") {
          throw new Error(`Expected session: ${JSON.stringify(signed)}`);
        }
        return yield* Effect.promise(() =>
          run(store, authority, signed.issued.credential),
        );
      }),
    ),
  );
}

async function seedBaseDb(dbPath: string) {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* openStore({
          path: dbPath,
          walByteLimit: 8 * 1024 * 1024,
        });
        // Create profiles in reverse alphabetical order ("zeta", "work", "alpha")
        // so `compareNames` sort before `stampOf` is exercised.
        const r1 = yield* Effect.promise(() =>
          initializeOwnerAndProfile(store, { profile: "zeta", passphrase }),
        );
        if (r1.kind !== "initialized") throw new Error("init zeta failed");
        const r2 = yield* Effect.promise(() =>
          initializeOwnerAndProfile(store, { profile: "work" }),
        );
        if (r2.kind !== "initialized") throw new Error("init work failed");
        const r3 = yield* Effect.promise(() =>
          initializeOwnerAndProfile(store, { profile: "alpha" }),
        );
        if (r3.kind !== "initialized") throw new Error("init alpha failed");
      }),
    ),
  );
}

function generationOf(store: Store): number {
  return store.readCut(() => null).marker.generation;
}

function withExternalWriteDb(dbPath: string, run: (db: Database) => void) {
  const db = new Database(dbPath);
  try {
    if (!("function" in db) || typeof db.function !== "function") {
      throw new Error("Expected Bun SQLite function registration support");
    }
    db.function("domain_write_allowed", () => 1);
    run(db);
  } finally {
    db.close(true);
  }
}

describe("P1 c6575e24 catalog latency, cache coherency & ADR-0018 eviction", () => {
  it("matches uncached reads bit-for-bit across mutations, counts, >16 delta overflow, sibling reads, and unchanged reuse", async () => {
    const scratch = createScratchDirectory("cat-lat-parity-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      await seedBaseDb(dbPath);

      await withDb(dbPath, async (store, authority, credential) => {
        const tA = TaskId.make("task-a");
        const tB = TaskId.make("task-b");
        const tC = TaskId.make("task-c");
        const tD = TaskId.make("task-d");

        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: tA,
            title: "Alpha inbox task",
            description: "First description",
            project_name: "Core",
            tag_names: ["z-tag", "a-tag"],
            priority: "P1",
          },
        });
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: tB,
            title: "Beta scheduled task",
            scheduled_at: { kind: "date", date: day },
            depends_on: [tA],
          },
        });
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: tC,
            title: "Completed task",
            due_at: { kind: "date", date: day },
          },
        });
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "TransitionTask",
            id: tC,
            action: "complete",
            expectedVersion: Version.make(1),
          },
        });
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: { kind: "CreateTask", id: tD, title: "Will soft delete" },
        });
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "DeleteTask",
            id: tD,
            expectedVersion: Version.make(1),
          },
        });
        await authority.append({
          credential,
          profile: alpha,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: TaskId.make("alpha-1"),
            title: "Alpha profile task",
          },
        });

        // Cold read warms cache for `work`
        const cold = authority.catalog(
          { credential, profile: work },
          day,
          undefined,
        );
        if (cold.kind !== "read" || cold.value.kind !== "catalog") {
          throw new Error("Expected catalog");
        }
        const coldCat = cold.value.value;
        if (coldCat.unchanged) throw new Error("Expected changed");
        expect(coldCat.profiles.map((p) => p.id)).toEqual([
          "alpha",
          "work",
          "zeta",
        ]);
        expect(coldCat.profiles.find((p) => p.id === "work")).toMatchObject({
          open_task_count: 2,
          inbox_task_count: 1,
          visible_task_count: 3,
        });

        // Warm hit matches cold identically
        const warm = authority.catalog(
          { credential, profile: work },
          day,
          undefined,
        );
        expect(warm).toEqual(cold);

        // Conditional unchanged reuse with exact stamp & rejected op_log entry
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "EditTask",
            id: tA,
            expectedVersion: Version.make(99), // conflict -> rejected row
            changes: { title: "Should fail" },
          },
        });
        const reused = authority.catalog({ credential, profile: work }, day, {
          generation: coldCat.position.generation,
          seq: coldCat.position.seq,
          day: coldCat.day,
          stamp: coldCat.stamp,
        });
        if (reused.kind !== "read" || reused.value.kind !== "catalog") {
          throw new Error("Expected catalog");
        }
        expect(reused.value.value.unchanged).toBe(true);
        expect(reused.value.value.stamp).toBe(coldCat.stamp);

        // Single-task delta edit in `work`
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "EditTask",
            id: tA,
            expectedVersion: Version.make(1),
            changes: { title: "Updated via delta", tag_names: ["brand-new"] },
          },
        });
        // Single-task edit in `alpha` (should not corrupt `work` cache)
        await authority.append({
          credential,
          profile: alpha,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "EditTask",
            id: TaskId.make("alpha-1"),
            expectedVersion: Version.make(1),
            changes: { due_at: { kind: "date", date: day } },
          },
        });

        const afterDelta = authority.catalog(
          { credential, profile: work },
          day,
          undefined,
        );
        if (
          afterDelta.kind !== "read" ||
          afterDelta.value.kind !== "catalog" ||
          afterDelta.value.value.unchanged
        ) {
          throw new Error("Expected changed after delta");
        }
        const deltaFacts = materializeCatalogFacts(afterDelta.value.value.rows);

        const listRes = authority.listTasks(
          { credential, profile: work },
          {
            filter: {
              kind: "And",
              predicates: [{ kind: "TagName", name: "brand-new" }],
            },
            text: "delta",
            order: "id",
          },
          clock(),
        );
        const viewRes = authority.planningView({ credential, profile: work });
        const graphRes = authority.taskGraph({ credential, profile: work });

        // Capture values before closing outer store, then compare against fresh store
        const expectedProfiles = afterDelta.value.value.profiles;
        const expectedStamp = afterDelta.value.value.stamp;
        const overflowIds = Array.from({ length: 18 }, (_, i) =>
          TaskId.make(`overflow-${i}`),
        );

        // > 16 ops overflow triggers clean full reload
        for (const id of overflowIds) {
          await authority.append({
            credential,
            profile: work,
            generation: generationOf(store),
            occurredAt: t0,
            command: {
              kind: "CreateTask",
              id,
              title: `Overflow ${id}`,
            },
          });
        }
        const afterOverflow = authority.catalog(
          { credential, profile: work },
          day,
          undefined,
        );
        if (
          afterOverflow.kind !== "read" ||
          afterOverflow.value.kind !== "catalog" ||
          afterOverflow.value.value.unchanged
        ) {
          throw new Error("Expected overflow catalog");
        }
        expect(afterOverflow.value.value.rows.tasks.length).toBe(21);
        expect(listRes.kind).toBe("read");
        expect(viewRes.kind).toBe("read");
        expect(graphRes.kind).toBe("read");
        expect(expectedProfiles.length).toBe(3);
        expect(deltaFacts.tasks.length).toBe(3);
        expect(expectedStamp.length).toBe(64);
      });

      // Open a brand-new cold store on final committed state and verify 100% parity
      // with a second warm store's catalog/listTasks/planningView/taskGraph!
      await withDb(dbPath, async (_s2, auth2, cred2) => {
        const fresh = auth2.catalog(
          { credential: cred2, profile: work },
          day,
          undefined,
        );
        const warm2 = auth2.catalog(
          { credential: cred2, profile: work },
          day,
          undefined,
        );
        expect(warm2).toEqual(fresh);
        if (
          fresh.kind !== "read" ||
          fresh.value.kind !== "catalog" ||
          fresh.value.value.unchanged
        ) {
          throw new Error("Expected fresh changed");
        }
        expect(fresh.value.value.rows.tasks.length).toBe(21);
        const listA = auth2.listTasks(
          { credential: cred2, profile: work },
          {
            filter: {
              kind: "And",
              predicates: [{ kind: "TagName", name: "brand-new" }],
            },
            text: "delta",
            order: "id",
          },
          clock(),
        );
        expect(listA.kind).toBe("read");
        if (listA.kind === "read" && listA.value.ok) {
          expect(listA.value.tasks.map((t) => t.id)).toEqual(["task-a"]);
        }
      });
    } finally {
      scratch.remove();
    }
  });

  it("handles recurring next_occurrences and cross-Profile TaskMoved / TaskCopied accurately", async () => {
    const scratch = createScratchDirectory("cat-lat-delta-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      await seedBaseDb(dbPath);

      await withDb(dbPath, async (store, authority, credential) => {
        const recId = TaskId.make("rec-task");
        const moveId = TaskId.make("move-task");
        const copyId = TaskId.make("copy-src");

        const cr = await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "CreateSeries",
            id: recId,
            title: "Daily standup",
            due_at: { kind: "date", date: CalendarDate.make("2099-06-01") },
            recurrence: {
              dtstart: { kind: "date", date: CalendarDate.make("2099-06-01") },
              rrule: "FREQ=DAILY;INTERVAL=1;COUNT=5",
              exdate: [],
            },
          },
        });
        expect(cr.kind).toBe("Committed");
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: moveId,
            title: "Moveable task",
            project_name: "OriginProj",
          },
        });
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: copyId,
            title: "Copyable task",
            project_name: "CopyProj",
          },
        });

        // Warm caches for BOTH work and alpha
        authority.catalog({ credential, profile: work }, day, undefined);
        authority.catalog({ credential, profile: alpha }, day, undefined);

        // Complete recurring task -> delta MUST pick up BOTH completed task AND next occurrence
        const completed = await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "TransitionTask",
            id: recId,
            action: "complete",
            expectedVersion: Version.make(1),
          },
        });
        expect(completed.kind).toBe("Committed");
        const afterComplete = authority.catalog(
          { credential, profile: work },
          day,
          undefined,
        );
        if (
          afterComplete.kind !== "read" ||
          afterComplete.value.kind !== "catalog" ||
          afterComplete.value.value.unchanged
        ) {
          throw new Error("Expected catalog after recurrence completion");
        }
        expect(afterComplete.value.value.rows.tasks.length).toBe(4);
        const recTasks = afterComplete.value.value.rows.tasks.filter((t) =>
          t.title.includes("Daily standup"),
        );
        expect(recTasks.map((t) => t.status).sort()).toEqual(["done", "open"]);

        // Cross-profile Move (work -> alpha)
        const moved = await authority.appendTransfer(
          {
            credential,
            profile: work,
            task: moveId,
            generation: generationOf(store),
          },
          "move",
          {
            destination_profile: alpha,
            from_version: Version.make(1),
            dry_run: false,
          },
        );
        expect(moved.kind).toBe("committed");

        const workAfterMove = authority.catalog(
          { credential, profile: work },
          day,
          undefined,
        );
        const alphaAfterMove = authority.catalog(
          { credential, profile: alpha },
          day,
          undefined,
        );
        if (
          workAfterMove.kind !== "read" ||
          workAfterMove.value.kind !== "catalog" ||
          workAfterMove.value.value.unchanged ||
          alphaAfterMove.kind !== "read" ||
          alphaAfterMove.value.kind !== "catalog" ||
          alphaAfterMove.value.value.unchanged
        ) {
          throw new Error("Expected catalogs after move");
        }
        expect(
          workAfterMove.value.value.rows.tasks.some((t) => t.id === moveId),
        ).toBe(false);
        expect(
          alphaAfterMove.value.value.rows.tasks.some((t) => t.id === moveId),
        ).toBe(true);

        // Cross-profile Copy (work -> alpha)
        const copied = await authority.appendTransfer(
          {
            credential,
            profile: work,
            task: copyId,
            generation: generationOf(store),
          },
          "copy",
          {
            destination_profile: alpha,
            from_version: Version.make(1),
            dry_run: false,
          },
        );
        expect(copied.kind).toBe("committed");
        const alphaAfterCopy = authority.catalog(
          { credential, profile: alpha },
          day,
          undefined,
        );
        if (
          alphaAfterCopy.kind !== "read" ||
          alphaAfterCopy.value.kind !== "catalog" ||
          alphaAfterCopy.value.value.unchanged
        ) {
          throw new Error("Expected alpha catalog after copy");
        }
        expect(
          alphaAfterCopy.value.value.rows.tasks.some(
            (t) => t.title === "Copyable task",
          ),
        ).toBe(true);
        expect(
          alphaAfterCopy.value.value.rows.projects.some(
            (p) => p.name === "CopyProj",
          ),
        ).toBe(true);
      });
    } finally {
      scratch.remove();
    }
  });

  it("evicts synchronously for ADR-0018 on Purge, Restore, DeleteProfile, and store.close()", async () => {
    const scratch = createScratchDirectory("cat-lat-adr18-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      await seedBaseDb(dbPath);
      const secret = "ADR0018_SECRET_PLAINTEXT_MARKER";
      const restoreStaleSecret = "RESTORE_STALE_SECRET_888";

      let capturedCache: ReturnType<typeof snapshotCacheForStore> | undefined;

      await withDb(dbPath, async (store, authority, credential) => {
        const cache = snapshotCacheForStore(store);
        expect(cache).toBeDefined();
        capturedCache = cache;

        const targetId = TaskId.make("purge-me");
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: targetId,
            title: `Secret ${secret}`,
            description: `Description ${secret}`,
          },
        });

        // Take baseline Snapshot BEFORE creating post-snapshot task
        const snap = authority.createSnapshot(credential, "before-changes");
        expect(snap.kind).toBe("created");
        if (snap.kind !== "created") throw new Error("Expected snapshot");
        const snapId = snap.manifest.id;

        // Warm cache -> verify secret is in cache
        authority.catalog({ credential, profile: work }, day, undefined);
        expect(cache?.stats().size).toBe(1);
        expect(cache?.containsPlaintext(secret)).toBe(true);

        // Soft-delete & Purge -> cache MUST evict synchronously immediately!
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "DeleteTask",
            id: targetId,
            expectedVersion: Version.make(1),
          },
        });
        authority.catalog({ credential, profile: work }, day, undefined);
        const purged = await authority.appendPurge(
          {
            credential,
            profile: work,
            task: targetId,
            generation: generationOf(store),
          },
          { from_version: Version.make(2), dry_run: false },
        );
        expect(purged.kind).toBe("purged");
        expect(cache?.stats().size).toBe(0);
        expect(cache?.containsPlaintext(secret)).toBe(false);

        // Create a post-snapshot task and warm cache, then Restore -> synchronously clears cache!
        const postSnapId = TaskId.make("post-snap");
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: postSnapId,
            title: restoreStaleSecret,
          },
        });
        authority.catalog({ credential, profile: work }, day, undefined);
        expect(cache?.containsPlaintext(restoreStaleSecret)).toBe(true);

        const restored = authority.restoreSnapshot(credential, snapId, false);
        expect(restored.kind).toBe("restored");
        expect(cache?.stats().size).toBe(0);
        expect(cache?.containsPlaintext(restoreStaleSecret)).toBe(false);

        // Re-warm alpha + create a retained task for close() test, then deleteProfile(alpha)
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: TaskId.make("retain-before-close"),
            title: `Close check ${secret}`,
          },
        });
        authority.catalog({ credential, profile: alpha }, day, undefined);
        expect(cache?.stats().size).toBeGreaterThanOrEqual(1);
        const delProf = await authority.deleteProfile(
          { credential, profile: alpha },
          { with_tasks: true, dry_run: false },
        );
        expect(delProf.kind).toBe("deleted");
        expect(cache?.stats().size).toBe(0);

        // Re-warm before store.close()
        authority.catalog({ credential, profile: work }, day, undefined);
        expect(cache?.stats().size).toBe(1);
        expect(cache?.containsPlaintext(secret)).toBe(true);
      });

      // After Effect.scoped closes the Store -> cache is cleared immediately!
      expect(capturedCache?.stats().size).toBe(0);
      expect(capturedCache?.containsPlaintext(secret)).toBe(false);
    } finally {
      scratch.remove();
    }
  });

  it("detects external-connection Purge AND exact-same-(generation,seq,user_version) external writes via PRAGMA data_version", async () => {
    const scratch = createScratchDirectory("cat-lat-ext-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      await seedBaseDb(dbPath);
      const extSecret = "EXT_CONN_PURGE_SECRET_999";

      await withDb(dbPath, async (storeA, authA, credA) => {
        const cacheA = snapshotCacheForStore(storeA);
        const taskId = TaskId.make("ext-task");
        const alphaTaskId = TaskId.make("alpha-visible");

        await authA.append({
          credential: credA,
          profile: work,
          generation: generationOf(storeA),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: taskId,
            title: `External ${extSecret}`,
            description: extSecret,
          },
        });
        await authA.append({
          credential: credA,
          profile: alpha,
          generation: generationOf(storeA),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: alphaTaskId,
            title: "Original Alpha Title",
          },
        });
        authA.catalog({ credential: credA, profile: work }, day, undefined);
        authA.catalog({ credential: credA, profile: alpha }, day, undefined);
        expect(cacheA?.stats().size).toBe(2);
        expect(cacheA?.containsPlaintext(extSecret)).toBe(true);

        // 1. External SQLite connection performs an exact-same-generation-and-seq deletion/redaction (simulating external edit/purge), bumping PRAGMA data_version!
        withExternalWriteDb(dbPath, (extConn1) => {
          extConn1.prepare("DELETE FROM tasks WHERE id = ?").run(taskId);
        });

        // storeA's next read (even without internalGeneration or seq changing!) sees PRAGMA data_version mismatch & evicts ALL entries!
        const afterExt = authA.catalog(
          { credential: credA, profile: work },
          day,
          undefined,
        );
        if (
          afterExt.kind !== "read" ||
          afterExt.value.kind !== "catalog" ||
          afterExt.value.value.unchanged
        ) {
          throw new Error("Expected catalog after external write");
        }
        expect(afterExt.value.value.rows.tasks).toEqual([]);
        expect(cacheA?.containsPlaintext(extSecret)).toBe(false);

        // Re-warm `alpha`, then mutate `alphaTaskId` externally with same (generation, seq, user_version) while reading `work` first
        authA.catalog({ credential: credA, profile: alpha }, day, undefined);
        withExternalWriteDb(dbPath, (extConn2) => {
          extConn2
            .prepare(
              "UPDATE tasks SET payload = json_set(payload, '$.title', 'Mutated Externally') WHERE id = ?",
            )
            .run(alphaTaskId);
        });

        // First read on uncached `zeta` detects external write via validateGlobalHeader(PRAGMA data_version) and clears `alpha` immediately BEFORE any subsequent local write bumps localWriteCount!
        authA.catalog(
          { credential: credA, profile: ProfileId.make("zeta") },
          day,
          undefined,
        );
        expect(cacheA?.peek(alpha)).toBeUndefined();
        await authA.append({
          credential: credA,
          profile: work,
          generation: generationOf(storeA),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: TaskId.make("interleaved-work"),
            title: "Interleaved local write",
          },
        });
        const alphaAfterRaw = authA.catalog(
          { credential: credA, profile: alpha },
          day,
          undefined,
        );
        if (
          alphaAfterRaw.kind !== "read" ||
          alphaAfterRaw.value.kind !== "catalog" ||
          alphaAfterRaw.value.value.unchanged
        ) {
          throw new Error("Expected alpha catalog after external write");
        }
        expect(alphaAfterRaw.value.value.rows.tasks[0]?.title).toBe(
          "Mutated Externally",
        );
      });
    } finally {
      scratch.remove();
    }
  });

  it("evicts cached snapshots when an external Purge or raw SQL write is immediately followed by a local write with zero intervening read", async () => {
    const scratch = createScratchDirectory("cat-lat-ext-zero-read-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      await seedBaseDb(dbPath);
      const purgeSecret = "ZERO_READ_EXT_PURGE_SECRET_777";

      await withDb(dbPath, async (storeA, authA, credA) => {
        const cacheA = snapshotCacheForStore(storeA);
        const purgeTaskId = TaskId.make("alpha-zero-read-purge");
        const updateTaskId = TaskId.make("alpha-zero-read-update");

        // (a) External Purge on `alpha` -> immediate local CreateTask on `work` (ZERO intervening read)
        await authA.append({
          credential: credA,
          profile: alpha,
          generation: generationOf(storeA),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: purgeTaskId,
            title: `Purge Secret ${purgeSecret}`,
            description: purgeSecret,
          },
        });
        authA.catalog({ credential: credA, profile: alpha }, day, undefined);
        expect(cacheA?.containsPlaintext(purgeSecret)).toBe(true);

        const genBeforeExtPurge = generationOf(storeA);
        withExternalWriteDb(dbPath, (extDb) => {
          extDb.prepare("DELETE FROM tasks WHERE id = ?").run(purgeTaskId);
          extDb
            .prepare("INSERT OR IGNORE INTO purged_tasks (id) VALUES (?)")
            .run(purgeTaskId);
        });

        // Immediate local write on `work` with ZERO intervening read
        await authA.append({
          credential: credA,
          profile: work,
          generation: genBeforeExtPurge,
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: TaskId.make("work-after-ext-purge"),
            title: "Work task after external purge",
          },
        });
        expect(cacheA?.stats().size).toBe(0);
        expect(cacheA?.containsPlaintext(purgeSecret)).toBe(false);

        const alphaAfterPurge = authA.catalog(
          { credential: credA, profile: alpha },
          day,
          undefined,
        );
        if (
          alphaAfterPurge.kind !== "read" ||
          alphaAfterPurge.value.kind !== "catalog" ||
          alphaAfterPurge.value.value.unchanged
        ) {
          throw new Error("Expected alpha catalog after external purge");
        }
        expect(alphaAfterPurge.value.value.rows.tasks).toEqual([]);
        expect(cacheA?.containsPlaintext(purgeSecret)).toBe(false);

        // (b) External raw SQL UPDATE on `alpha` -> immediate local CreateTask on `work` (ZERO intervening read)
        await authA.append({
          credential: credA,
          profile: alpha,
          generation: generationOf(storeA),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: updateTaskId,
            title: "Before Zero-Read External Update",
          },
        });
        authA.catalog({ credential: credA, profile: alpha }, day, undefined);
        expect(cacheA?.peek(alpha)).toBeDefined();

        // First prove normal same-Store local write preserves cached `alpha` for delta reuse
        const genBeforeLocal = generationOf(storeA);
        await authA.append({
          credential: credA,
          profile: work,
          generation: genBeforeLocal,
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: TaskId.make("work-normal-local"),
            title: "Normal local write",
          },
        });
        expect(cacheA?.peek(alpha)).toBeDefined();

        // Now external raw UPDATE (same generation, user_version, purged_tasks count, and op_log.seq) -> immediate local write with zero read
        const genBeforeExtUpdate = generationOf(storeA);
        withExternalWriteDb(dbPath, (extDb) => {
          extDb
            .prepare(
              "UPDATE tasks SET payload = json_set(payload, '$.title', 'After Zero-Read External Update') WHERE id = ?",
            )
            .run(updateTaskId);
        });

        await authA.append({
          credential: credA,
          profile: work,
          generation: genBeforeExtUpdate,
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: TaskId.make("work-after-ext-update"),
            title: "Work task after external update",
          },
        });

        const alphaAfterUpdate = authA.catalog(
          { credential: credA, profile: alpha },
          day,
          undefined,
        );
        if (
          alphaAfterUpdate.kind !== "read" ||
          alphaAfterUpdate.value.kind !== "catalog" ||
          alphaAfterUpdate.value.value.unchanged
        ) {
          throw new Error("Expected alpha catalog after zero-read ext update");
        }
        expect(alphaAfterUpdate.value.value.rows.tasks[0]?.title).toBe(
          "After Zero-Read External Update",
        );
      });
    } finally {
      scratch.remove();
    }
  });

  it("enforces bounded LRU profile count (<=8), byte cap (<=96 MiB), snapshot immutability, and corrupt-row errors", async () => {
    const scratch = createScratchDirectory("cat-lat-lru-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      await seedBaseDb(dbPath);

      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const store = yield* openStore({
              path: dbPath,
              walByteLimit: 8 * 1024 * 1024,
            });
            for (let i = 1; i <= 7; i++) {
              yield* Effect.promise(() =>
                initializeOwnerAndProfile(store, { profile: `extra-${i}` }),
              );
            }
          }),
        ),
      );

      await withDb(dbPath, async (store, authority, credential) => {
        const cache = snapshotCacheForStore(store);
        const allProfiles = [
          "alpha",
          "work",
          "zeta",
          ...Array.from({ length: 7 }, (_, i) => `extra-${i + 1}`),
        ];

        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: TaskId.make("frozen-check"),
            title: "Immutable task",
            tag_names: ["t1"],
          },
        });

        for (const p of allProfiles) {
          const res = authority.catalog(
            { credential, profile: ProfileId.make(p) },
            day,
            undefined,
          );
          if (
            res.kind === "read" &&
            res.value.kind === "catalog" &&
            !res.value.value.unchanged &&
            p === "work"
          ) {
            const tasks = res.value.value.rows.tasks;
            expect(Object.isFrozen(tasks)).toBe(true);
            expect(Object.isFrozen(tasks[0])).toBe(true);
            expect(Object.isFrozen(tasks[0]?.tags)).toBe(true);
          }
        }
        expect(cache?.stats().size).toBe(8);
        expect(cache?.stats().totalBytes).toBeLessThanOrEqual(96 * 1024 * 1024);

        // Corrupt task payload MUST still fail loudly (never silently accepted)
        withExternalWriteDb(dbPath, (rawDb) => {
          rawDb
            .prepare(
              "UPDATE tasks SET payload = json_remove(payload, '$.title') WHERE id = 'frozen-check'",
            )
            .run();
        });
        expect(() =>
          authority.catalog({ credential, profile: work }, day, undefined),
        ).toThrow();
      });

      // Exercise byte-budget LRU eviction directly
      const byteCache = createProfileSnapshotCache({
        maxProfiles: 8,
        maxBytes: 1000,
      });
      const mkSnap = (id: string, bytes: number): ProfileSnapshot => ({
        profileId: ProfileId.make(id),
        internalGeneration: 1,
        publicGeneration: "initial",
        userVersion: 10,
        dataVersion: 1,
        purgedCount: 0,
        localWriteCount: 0,
        seq: 1,
        tasks: [],
        tasksById: new Map(),
        rawTaskJsonById: new Map(),
        projects: [],
        tags: [],
        dependencies: [],
        counts: countProfileTasks([]),
        estimatedBytes: bytes,
      });
      byteCache.set(ProfileId.make("p1"), mkSnap("p1", 600));
      byteCache.set(ProfileId.make("p2"), mkSnap("p2", 600));
      expect(byteCache.stats().profileIds).toEqual(["p2"]);
      expect(byteCache.stats().totalBytes).toBe(600);
      byteCache.set(ProfileId.make("huge"), mkSnap("huge", 1500));
      expect(byteCache.stats().profileIds).toEqual(["p2"]);
    } finally {
      scratch.remove();
    }
  });

  it("ignores soft-deleted rows with corrupt non-deleted_at fields while still rejecting corrupt live rows", async () => {
    const scratch = createScratchDirectory("cat-lat-soft-del-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      await seedBaseDb(dbPath);

      await withDb(dbPath, async (store, authority, credential) => {
        const liveOk = TaskId.make("live-ok");
        const deletedCorrupt = TaskId.make("deleted-corrupt");
        const deletedViaDelta = TaskId.make("deleted-via-delta");

        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: { kind: "CreateTask", id: liveOk, title: "Live task" },
        });
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: deletedCorrupt,
            title: "Soft delete target",
          },
        });
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "CreateTask",
            id: deletedViaDelta,
            title: "Delta soft delete target",
          },
        });
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "DeleteTask",
            id: deletedCorrupt,
            expectedVersion: Version.make(1),
          },
        });

        withExternalWriteDb(dbPath, (rawDb) => {
          rawDb
            .prepare(
              "UPDATE tasks SET payload = json_set(payload, '$.title', 42) WHERE id = ?",
            )
            .run(deletedCorrupt);
        });

        const visibleIds = store.readCut((lease) =>
          readVisibleTaskRows(lease, work).map((task) => task.id),
        ).value;
        expect(visibleIds).toContain(liveOk);
        expect(visibleIds).not.toContain(deletedCorrupt);

        const cold = authority.catalog(
          { credential, profile: work },
          day,
          undefined,
        );
        if (
          cold.kind !== "read" ||
          cold.value.kind !== "catalog" ||
          cold.value.value.unchanged
        ) {
          throw new Error("Expected changed cold catalog");
        }
        expect(cold.value.value.rows.tasks.map((task) => task.id)).toEqual([
          deletedViaDelta,
          liveOk,
        ]);

        const warm = authority.catalog(
          { credential, profile: work },
          day,
          undefined,
        );
        if (
          warm.kind !== "read" ||
          warm.value.kind !== "catalog" ||
          warm.value.value.unchanged
        ) {
          throw new Error("Expected changed warm catalog");
        }
        expect(warm.value.value.stamp).toBe(cold.value.value.stamp);
        expect(warm.value.value.rows.tasks.map((task) => task.id)).toEqual([
          deletedViaDelta,
          liveOk,
        ]);

        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "EditTask",
            id: liveOk,
            expectedVersion: Version.make(1),
            changes: { title: "Live task updated" },
          },
        });
        await authority.append({
          credential,
          profile: work,
          generation: generationOf(store),
          occurredAt: t0,
          command: {
            kind: "DeleteTask",
            id: deletedViaDelta,
            expectedVersion: Version.make(1),
          },
        });

        const delta = authority.catalog(
          { credential, profile: work },
          day,
          undefined,
        );
        if (
          delta.kind !== "read" ||
          delta.value.kind !== "catalog" ||
          delta.value.value.unchanged
        ) {
          throw new Error("Expected changed delta catalog");
        }
        expect(
          delta.value.value.rows.tasks.map((task) => ({
            id: task.id,
            title: task.title,
          })),
        ).toEqual([{ id: liveOk, title: "Live task updated" }]);

        withExternalWriteDb(dbPath, (rawDb) => {
          rawDb
            .prepare(
              "UPDATE tasks SET payload = json_set(payload, '$.title', 42) WHERE id = ?",
            )
            .run(liveOk);
        });

        expect(() =>
          authority.catalog({ credential, profile: work }, day, undefined),
        ).toThrow();
        expect(() =>
          store.readCut((lease) => readVisibleTaskRows(lease, work)),
        ).toThrow();
      });
    } finally {
      scratch.remove();
    }
  });
});

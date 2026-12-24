import { randomUUID } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  CalendarDate,
  Instant,
  inputLimits,
  ProfileId,
  TaskId,
  Version,
} from "@todo/domain";
import { hasPrivateMode } from "@todo/private-files";
import { Effect } from "effect";
import { vi } from "vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import {
  canLinkFiles,
  closeFileToOthers,
  linkFolder,
  openToOthers,
} from "../../../scripts/test-files.ts";

let copyHook: ((source: string, destination: string) => void) | undefined;
let firstSeriesTimeCalls = 0;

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
  return {
    copyStagedSnapshot(source: string, destination: string) {
      copyStagedSnapshotLeaseFree(source, destination);
      copyHook?.(source, destination);
    },
  };
});

vi.mock("../src/append/resolve-series.ts", async () => {
  const actual = await vi.importActual<
    typeof import("../src/append/resolve-series.ts")
  >("../src/append/resolve-series.ts");
  return {
    ...actual,
    firstSeriesTime(recurrence: Parameters<typeof actual.firstSeriesTime>[0]) {
      firstSeriesTimeCalls += 1;
      return actual.firstSeriesTime(recurrence);
    },
  };
});

import { appendObservations } from "../src/append/observations.ts";
import { resolveTask } from "../src/append/resolve.ts";
import { initializeOwnerAndProfile } from "../src/authority/initialize.ts";
import {
  createAuthority,
  MigrationRefusal,
  migrateLegacyStore,
  openStore,
  runDailySnapshot,
  type Store,
  verifyMigratedStore,
} from "../src/index.ts";
import {
  assertNoSnapshotSidecars,
  readManifest,
  snapshotDirectory,
} from "../src/snapshots/files.ts";
import { writeJournal } from "../src/snapshots/journal.ts";
import { listSnapshots } from "../src/snapshots/list.ts";
import { pruneSnapshots } from "../src/snapshots/prune.ts";
import {
  SnapshotRefusal,
  snapshotDirectoryMessage,
} from "../src/snapshots/refusal.ts";
import { restoreSnapshot } from "../src/snapshots/restore.ts";
import {
  prepareStage,
  removeStage,
  stagePath,
} from "../src/snapshots/stage.ts";
import { verifySnapshot } from "../src/snapshots/verify.ts";
import { attachmentFilesOf, withWriter } from "../src/sqlite/store.ts";
import { createRichC15Fixture } from "./fixtures/c15-fixture.ts";

const t0 = Instant.make("2026-11-21T10:11:12.000Z");
const now = () => Date.parse("2026-11-21T10:11:12.000Z");
const passphrase = "m8-4-security-remediation-passphrase";
const work = ProfileId.make("work");
const play = ProfileId.make("play");
const one = Version.make(1);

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

async function seedOwner(store: Store, profiles: readonly string[] = ["work"]) {
  const [first, ...rest] = profiles;
  if (!first) throw new Error("Need at least one profile");
  const r0 = await initializeOwnerAndProfile(
    store,
    { profile: first, passphrase },
    now,
  );
  if (r0.kind !== "initialized") throw new Error("Owner init failed");
  for (const profile of rest) {
    const r = await initializeOwnerAndProfile(store, { profile }, now);
    if (r.kind !== "initialized") throw new Error(`Init ${profile} failed`);
  }
  const authority = createAuthority(store, { now });
  const sign = await authority.signIn(passphrase);
  if (sign.kind !== "issued") throw new Error("Sign-in failed");
  return { authority, session: sign.issued.credential };
}

const exdateDay = CalendarDate.make("2026-04-02");
const dtstartDay = CalendarDate.make("2026-04-01");

function makeExdates(count: number) {
  return Array.from({ length: count }, () => ({
    kind: "date" as const,
    date: exdateDay,
  }));
}

describe("M8-4 Round 2 PLATFORM security & correctness remediation", () => {
  it("M8-4-PLAT-01 (1A/1B/1C): hardens readManifest, verifySnapshot, stage 0600 creation, directory symlinks, and retention.json", async () => {
    const scratch = createScratchDirectory("m84-plat-01-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      await withOpenDb(dbPath, async (store) => {
        const { authority, session } = await seedOwner(store, ["work"]);
        const created = authority.createSnapshot(session, "clean-base");
        if (created.kind !== "created")
          throw new Error("Snapshot create failed");
        const snap = created.manifest;
        const dir = snapshotDirectory(dbPath);
        const manifestPath = join(dir, `${snap.id}.json`);

        expect(() => readManifest(dir, randomUUID())).toThrow(SnapshotRefusal);

        // Hardlinked or permissive manifest/sqlite rejected
        const linkJson = join(scratch.path, "hardlink.json");
        linkSync(manifestPath, linkJson);
        expect(() => readManifest(dir, snap.id)).toThrow(
          /Expected a single-link regular 0600 file/,
        );
        unlinkSync(linkJson);

        openToOthers(snap.path, 0o644);
        expect(() => readManifest(dir, snap.id)).toThrow(
          /Expected a single-link regular 0600 file/,
        );
        expect(() => verifySnapshot(snap)).toThrow(
          /Expected a single-link regular 0600 file/,
        );
        closeFileToOthers(snap.path);

        // Stray sidecars rejected cleanly with invalid_snapshot
        const walSidecar = `${snap.path}-wal`;
        writeFileSync(walSidecar, "x", { mode: 0o600 });
        expect(() => readManifest(dir, snap.id)).toThrow(SnapshotRefusal);
        expect(() => verifySnapshot(snap)).toThrow(SnapshotRefusal);
        expect(() => assertNoSnapshotSidecars(snap.path)).toThrow(
          "Snapshot has unexpected SQLite sidecars",
        );
        unlinkSync(walSidecar);

        // Stage creation avoids umask race & rejects symlinked source (ELOOP)
        const stage = stagePath(dir);
        const savedUmask = process.umask(0o000);
        try {
          prepareStage({
            source: snap.path,
            stage,
            purged: [],
            cleanup: [],
            files: attachmentFilesOf(store),
          });
          expect(hasPrivateMode(stage, lstatSync(stage), 0o600)).toBe(true);
        } finally {
          process.umask(savedUmask);
          removeStage(stage);
        }
        if (canLinkFiles) {
          const sourceLink = join(scratch.path, "source-link.sqlite");
          symlinkSync(snap.path, sourceLink);
          const linkStage = stagePath(dir);
          expect(() =>
            prepareStage({
              source: sourceLink,
              stage: linkStage,
              purged: [],
              cleanup: [],
              files: attachmentFilesOf(store),
            }),
          ).toThrow();
          removeStage(linkStage);
        }

        // 1B: retention.json permits user-owned 0644, rejects symlinks, hardlinks, group/world writable
        const retPath = join(dir, "retention.json");
        writeFileSync(
          retPath,
          JSON.stringify({ daily: 7, weekly: 4, pre_change_days: 30 }),
          { mode: 0o644 },
        );
        expect(pruneSnapshots(dbPath, true, now()).retained).toBe(1);
        openToOthers(retPath, 0o666);
        expect(() => pruneSnapshots(dbPath, true, now())).toThrow(
          /Expected a regular retention policy file/,
        );
        unlinkSync(retPath);
        if (canLinkFiles) {
          const realRet = join(scratch.path, "real-ret.json");
          writeFileSync(
            realRet,
            JSON.stringify({ daily: 7, weekly: 4, pre_change_days: 30 }),
            { mode: 0o600 },
          );
          symlinkSync(realRet, retPath);
          expect(() => pruneSnapshots(dbPath, true, now())).toThrow(
            /Expected a regular retention policy file/,
          );
          unlinkSync(retPath);
        }

        // 1A: missing .sqlite keeps GET manifest readable, throws storage error in verifySnapshot
        const copySql = join(scratch.path, "kept.sqlite");
        copyFileSync(snap.path, copySql);
        unlinkSync(snap.path);
        expect(readManifest(dir, snap.id).value.id).toBe(snap.id);
        expect(() => verifySnapshot(snap)).toThrow(
          "Snapshot database file is missing",
        );
        copyFileSync(copySql, snap.path);
        closeFileToOthers(snap.path);

        // Symlinked snapshots/ directory rejected across readManifest, list, prune, daily
        const realDir = join(scratch.path, "snapshots-real");
        renameSync(dir, realDir);
        linkFolder(realDir, dir);
        for (const fn of [
          () => readManifest(dir, snap.id),
          () => listSnapshots(dbPath),
          () => pruneSnapshots(dbPath, true, now()),
          () => runDailySnapshot(store, () => now() + 86_400_000),
        ]) {
          expect(fn).toThrow(snapshotDirectoryMessage);
        }
        unlinkSync(dir);
        renameSync(realDir, dir);
      });

      // 1C: openStore reconcilePurgedIds never follows a symlinked snapshots/ folder
      const dbLink = join(scratch.path, "sym", "todo.db");
      mkdirSync(join(scratch.path, "sym"), { mode: 0o700 });
      const foreignDir = join(scratch.path, "foreign-snaps");
      mkdirSync(foreignDir, { mode: 0o700 });
      writeJournal(foreignDir, [TaskId.make("phantom-id")]);
      linkFolder(foreignDir, snapshotDirectory(dbLink));
      await withOpenDb(dbLink, async (store) => {
        const purged = store.readCut((r) =>
          r.all("SELECT id FROM purged_tasks"),
        ).value;
        expect(purged).toEqual([]);
      });
    } finally {
      scratch.remove();
    }
  });

  it("M8-4-PLAT-01 (TOCTOU): re-verifies checksum/file inside withRestoreWriter before zero-copy replace", async () => {
    const scratch = createScratchDirectory("m84-plat-01-toctou-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      await withOpenDb(dbPath, async (store) => {
        const { authority, session } = await seedOwner(store, ["work"]);
        const cleanSnap = authority.createSnapshot(session, "clean");
        if (cleanSnap.kind !== "created") throw new Error("clean snap failed");

        await authority.append({
          credential: session,
          profile: work,
          occurredAt: t0,
          generation: 1,
          command: {
            kind: "CreateTask",
            id: TaskId.make("evil-task"),
            title: "EVIL_TOCTOU_TASK",
          },
        });
        const evilSnap = authority.createSnapshot(session, "evil");
        if (evilSnap.kind !== "created") throw new Error("evil snap failed");

        // Roll back to clean state first, then swap cleanSnap.path -> evilSnap.path
        // inside withRestoreWriter's pre-restore snapshot copy hook.
        const initialGen = store.readCut(() => null).marker.generation;
        let armed = true;
        copyHook = () => {
          if (!armed) return;
          armed = false;
          const tmp = `${cleanSnap.manifest.path}.swap`;
          copyFileSync(evilSnap.manifest.path, tmp);
          chmodSync(tmp, 0o600);
          renameSync(tmp, cleanSnap.manifest.path);
        };
        try {
          let caught: unknown;
          try {
            restoreSnapshot(store, cleanSnap.manifest.id, {
              dryRun: false,
              now,
            });
          } catch (error) {
            caught = error;
          }
          expect(caught).toBeInstanceOf(SnapshotRefusal);
          expect((caught as SnapshotRefusal).message).toBe(
            "Snapshot checksum mismatch; choose another Snapshot",
          );
          expect(store.readCut(() => null).marker.generation).toBe(initialGen);
        } finally {
          copyHook = undefined;
        }
      });
    } finally {
      scratch.remove();
    }
  });

  it("M8-4-PLAT-03: enforces exdate length bound before firstSeriesTime inside edit()", async () => {
    const scratch = createScratchDirectory("m84-plat-03-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      await withOpenDb(dbPath, async (store) => {
        const { authority, session } = await seedOwner(store, ["work"]);
        const ord = await authority.append({
          credential: session,
          profile: work,
          occurredAt: t0,
          generation: 1,
          command: {
            kind: "CreateTask",
            id: TaskId.make("ord"),
            title: "Ordinary",
          },
        });
        if (ord.kind !== "Committed") throw new Error("CreateTask failed");

        const seriesTask = await authority.append({
          credential: session,
          profile: work,
          occurredAt: t0,
          generation: 1,
          command: {
            kind: "CreateSeries",
            id: TaskId.make("ser"),
            title: "Recurring",
            recurrence: {
              dtstart: { kind: "date", date: dtstartDay },
              rrule: "FREQ=DAILY;COUNT=10",
              exdate: [],
            },
          },
        });
        if (seriesTask.kind !== "Committed")
          throw new Error("CreateSeries failed");

        firstSeriesTimeCalls = 0;
        withWriter(store, (writer) => {
          const tooMany = {
            dtstart: { kind: "date" as const, date: dtstartDay },
            rrule: "FREQ=DAILY;COUNT=10",
            exdate: makeExdates(inputLimits.exdates + 1),
          };
          const d1 = resolveTask(
            writer,
            work,
            t0,
            {
              kind: "SetRecurrence",
              id: TaskId.make("ord"),
              expectedVersion: one,
              changes: {},
              recurrence: tooMany,
            },
            appendObservations(undefined),
          );
          expect(d1).toMatchObject({ kind: "refused", reason: "validation" });

          const d2 = resolveTask(
            writer,
            work,
            t0,
            {
              kind: "EditSeries",
              id: TaskId.make("ser"),
              expectedVersion: one,
              changes: {},
              recurrence: tooMany,
            },
            appendObservations(undefined),
          );
          expect(d2).toMatchObject({ kind: "refused", reason: "validation" });
          expect(firstSeriesTimeCalls).toBe(0);
        });

        // Seed legacy series with 1,005 exdates: <=1,005 allowed, 1,006 rejected before parsing
        const legacyCount = inputLimits.exdates + 5;
        withWriter(store, (writer) => {
          const row = writer.all(
            "SELECT id, payload FROM series WHERE id = ?",
            seriesTask.task.occurrence?.series_id ?? "",
          )[0] as { id: string; payload: string };
          const parsed = JSON.parse(row.payload);
          parsed.recurrence.exdate = makeExdates(legacyCount);
          writer.run(
            "UPDATE series SET payload = ? WHERE id = ?",
            JSON.stringify(parsed),
            row.id,
          );

          firstSeriesTimeCalls = 0;
          const overLegacy = resolveTask(
            writer,
            work,
            t0,
            {
              kind: "EditSeries",
              id: TaskId.make("ser"),
              expectedVersion: one,
              changes: {},
              recurrence: {
                dtstart: { kind: "date", date: dtstartDay },
                rrule: "FREQ=DAILY;COUNT=10",
                exdate: makeExdates(legacyCount + 1),
              },
            },
            appendObservations(undefined),
          );
          expect(overLegacy).toMatchObject({
            kind: "refused",
            reason: "validation",
          });
          expect(firstSeriesTimeCalls).toBe(0);

          const withinLegacy = resolveTask(
            writer,
            work,
            t0,
            {
              kind: "EditSeries",
              id: TaskId.make("ser"),
              expectedVersion: one,
              changes: { title: "Still legacy ok" },
              recurrence: {
                dtstart: { kind: "date", date: dtstartDay },
                rrule: "FREQ=DAILY;COUNT=10",
                exdate: makeExdates(legacyCount),
              },
            },
            appendObservations(undefined),
          );
          expect(withinLegacy.kind).toBe("accepted");
          expect(firstSeriesTimeCalls).toBe(1);
        });
      });
    } finally {
      scratch.remove();
    }
  });

  it("M8-4-PLAT-04 (Option 4A): skips snapshots on absent-profile and empty/no-op imports, takes one on real work", async () => {
    const scratch = createScratchDirectory("m84-plat-04-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      await withOpenDb(dbPath, async (store) => {
        const { authority, session } = await seedOwner(store, ["work"]);
        const snapCount = () => {
          const r = authority.listSnapshots(session);
          if (r.kind !== "listed") throw new Error("list failed");
          return r.snapshots.length;
        };

        // Absent profile (empty or with work) & live empty/no-op imports create zero snapshots
        await authority.appendImport(
          { credential: session, profile: ProfileId.make("never-present") },
          { items: [], dry_run: false },
        );
        const absentWork = await authority.appendImport(
          { credential: session, profile: ProfileId.make("never-present") },
          {
            items: [{ external_id: "x1", title: "x1" }],
            dry_run: false,
          },
        );
        expect(absentWork.kind).toBe("absent_profile_with_work");
        await authority.appendImport(
          { credential: session, profile: work },
          { items: [], dry_run: false },
        );
        await authority.appendImport(
          { credential: session, profile: work },
          { items: [], close_missing: true, dry_run: false },
        );
        expect(snapCount()).toBe(0);

        // Live import with work takes 1 pre-import snapshot; close_missing on live external_id takes 1 more
        await authority.appendImport(
          { credential: session, profile: work },
          {
            items: [{ external_id: "x1", title: "Live work" }],
            dry_run: false,
          },
        );
        expect(snapCount()).toBe(1);
        await authority.appendImport(
          { credential: session, profile: work },
          { items: [], close_missing: true, dry_run: false },
        );
        expect(snapCount()).toBe(2);
        // Repeat close_missing with nothing left to cancel adds 0
        await authority.appendImport(
          { credential: session, profile: work },
          { items: [], close_missing: true, dry_run: false },
        );
        expect(snapCount()).toBe(2);
      });
    } finally {
      scratch.remove();
    }
  });

  it("M8-4-PLAT-06: bumps generation and rotates public_generation when open-time reconcilePurgedIds redacts swapped DB", async () => {
    const scratch = createScratchDirectory("m84-plat-06-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      const olderDb = join(scratch.path, "older.db");
      const targetId = TaskId.make("reconcile-me");
      let genBefore = 0;
      let pubBefore = "";
      let knownPos: {
        generation: string;
        seq: number;
        day: CalendarDate;
        stamp: string;
      };

      await withOpenDb(dbPath, async (store) => {
        const { authority, session } = await seedOwner(store, ["work"]);
        await authority.append({
          credential: session,
          profile: work,
          occurredAt: t0,
          generation: 1,
          command: { kind: "CreateTask", id: targetId, title: "Secret text" },
        });
        await authority.append({
          credential: session,
          profile: work,
          occurredAt: t0,
          generation: 1,
          command: {
            kind: "DeleteTask",
            id: targetId,
            expectedVersion: one,
          },
        });
        await authority.append({
          credential: session,
          profile: work,
          occurredAt: t0,
          generation: 1,
          command: {
            kind: "CreateTask",
            id: TaskId.make("keeper"),
            title: "Keeper",
          },
        });
        const cat = authority.catalog(
          { credential: session, profile: work },
          CalendarDate.make("2026-11-21"),
          undefined,
        );
        if (cat.kind !== "read" || cat.value.kind !== "catalog")
          throw new Error("catalog failed");
        const val = cat.value.value;
        if (val.unchanged) throw new Error("expected full catalog");
        genBefore = store.readCut(() => null).marker.generation;
        pubBefore = val.position.generation;
        knownPos = {
          generation: val.position.generation,
          seq: val.position.seq,
          day: val.day,
          stamp: val.stamp,
        };
        store.checkpoint("TRUNCATE");
        copyFileSync(dbPath, olderDb);

        const purged = await authority.appendPurge(
          {
            credential: session,
            profile: work,
            task: targetId,
            generation: genBefore,
          },
          { from_version: Version.make(2), dry_run: false },
        );
        expect(purged.kind).toBe("purged");
      });

      // Swap older pre-purge DB back in beside snapshots/purged.json and reopen
      for (const suffix of ["-wal", "-shm"])
        rmSync(dbPath + suffix, { force: true });
      copyFileSync(olderDb, dbPath);
      chmodSync(dbPath, 0o600);

      await withOpenDb(dbPath, async (store) => {
        const state = store.readCut((r) =>
          r.all("SELECT generation, public_generation FROM store_state"),
        ).value[0] as { generation: number; public_generation: string };
        expect(state.generation).toBe(genBefore + 1);
        expect(state.public_generation).not.toBe(pubBefore);

        const authority = createAuthority(store, { now });
        const sign = await authority.signIn(passphrase);
        if (sign.kind !== "issued") throw new Error("re-signin failed");
        const res = authority.catalog(
          { credential: sign.issued.credential, profile: work },
          knownPos.day,
          knownPos,
        );
        if (res.kind !== "read" || res.value.kind !== "catalog")
          throw new Error("catalog after swap failed");
        if (res.value.value.unchanged)
          throw new Error("expected refreshed catalog");
        expect(res.value.value.rows.tasks.some((t) => t.id === targetId)).toBe(
          false,
        );
      });
    } finally {
      scratch.remove();
    }
  });

  it("M8-4-PLAT-07: revokes tokens scoped to tombstoned (ProfileDeleted) profiles upon restore", async () => {
    const scratch = createScratchDirectory("m84-plat-07-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      await withOpenDb(dbPath, async (store) => {
        const { authority, session } = await seedOwner(store, ["work", "play"]);
        const sLive = authority.createSnapshot(session, "two-live");
        if (sLive.kind !== "created") throw new Error("sLive failed");

        const del = await authority.deleteProfile(
          { credential: session, profile: play },
          { with_tasks: true, dry_run: false },
        );
        expect(del.kind).toBe("deleted");
        const sDeleted = authority.createSnapshot(session, "play-deleted");
        if (sDeleted.kind !== "created") throw new Error("sDeleted failed");

        // Restore live state, issue playToken + workToken + unscopedToken, then restore sDeleted
        restoreSnapshot(store, sLive.manifest.id, { dryRun: false, now });
        const tPlay = authority.issueToken(session, {
          name: "play-tok",
          profile: play,
          scope: "read-write",
        });
        const tWork = authority.issueToken(session, {
          name: "work-tok",
          profile: work,
          scope: "read-only",
        });
        const tAll = authority.issueToken(session, {
          name: "all-tok",
          profile: null,
          scope: "read-only",
        });
        if (
          tPlay.kind !== "issued" ||
          tWork.kind !== "issued" ||
          tAll.kind !== "issued"
        )
          throw new Error("Token issue failed");

        restoreSnapshot(store, sDeleted.manifest.id, { dryRun: false, now });
        expect(authority.whoami(tPlay.issued.credential)).toMatchObject({
          kind: "auth_refused",
          detail: "invalid_credential",
        });
        expect(authority.whoami(tWork.issued.credential).kind).toBe(
          "credential",
        );
        expect(authority.whoami(tAll.issued.credential).kind).toBe(
          "credential",
        );
      });
    } finally {
      scratch.remove();
    }
  });

  it("M8-4-PLAT-09: verifyMigratedStore enforces privateFile, Schema decode, name===id, and private sqlite on baseline snapshot", () => {
    const f = createRichC15Fixture();
    try {
      const receipt = migrateLegacyStore({
        sourcePath: f.sourceDbPath,
        targetPath: f.targetDbPath,
      });
      const snapsDir = join(f.targetDir, "snapshots");
      const baseline = receipt.baseline_snapshot;
      if (!baseline) throw new Error("Expected baseline_snapshot");
      const jsonPath = join(snapsDir, `${baseline.id}.json`);
      const originalJson = readFileSync(jsonPath, "utf8");

      // (a) 0644 manifest refused
      openToOthers(jsonPath, 0o644);
      expect(() =>
        verifyMigratedStore({
          sourcePath: f.sourceDbPath,
          targetPath: f.targetDbPath,
        }),
      ).toThrow();
      closeFileToOthers(jsonPath);

      // (b) 0644 sqlite refused
      openToOthers(baseline.path, 0o644);
      expect(() =>
        verifyMigratedStore({
          sourcePath: f.sourceDbPath,
          targetPath: f.targetDbPath,
        }),
      ).toThrow();
      closeFileToOthers(baseline.path);

      // (c) Crafted manifest id !== filename (or traversal) refused as MigrationRefusal
      const parsed = JSON.parse(originalJson);
      writeFileSync(jsonPath, JSON.stringify({ ...parsed, id: randomUUID() }), {
        mode: 0o600,
      });
      expect(() =>
        verifyMigratedStore({
          sourcePath: f.sourceDbPath,
          targetPath: f.targetDbPath,
        }),
      ).toThrow(MigrationRefusal);

      // (d) Invalid schema manifest refused cleanly as MigrationRefusal
      writeFileSync(
        jsonPath,
        JSON.stringify({ ...parsed, id: "../../evil", seq: "bad" }),
        { mode: 0o600 },
      );
      expect(() =>
        verifyMigratedStore({
          sourcePath: f.sourceDbPath,
          targetPath: f.targetDbPath,
        }),
      ).toThrow(MigrationRefusal);

      // (e) Symlinked manifest refused
      if (canLinkFiles) {
        unlinkSync(jsonPath);
        const outside = join(f.scratchRoot, "outside.json");
        writeFileSync(outside, originalJson, { mode: 0o600 });
        symlinkSync(outside, jsonPath);
        expect(() =>
          verifyMigratedStore({
            sourcePath: f.sourceDbPath,
            targetPath: f.targetDbPath,
          }),
        ).toThrow();
      }
    } finally {
      f.cleanup();
    }
  });

  it("M8-4-PLAT-11 & M8-4-PLAT-12: unlinks .sqlite before .json on prune and preserves configured lexical attachment root", async () => {
    const scratch = createScratchDirectory("m84-plat-11-12-");
    const savedRoot = process.env.TODO_ATTACHMENT_ROOT;
    try {
      delete process.env.TODO_ATTACHMENT_ROOT;
      const realParent = join(scratch.path, "real-parent");
      const linkParent = join(scratch.path, "link-parent");
      mkdirSync(realParent, { mode: 0o700 });
      linkFolder(realParent, linkParent);
      const dbPath = join(linkParent, "todo.db");

      await withOpenDb(dbPath, async (store) => {
        expect(attachmentFilesOf(store).root).toBe(
          resolve(join(linkParent, "attachments")),
        );
        const { authority, session } = await seedOwner(store, ["work"]);
        const snap = authority.createSnapshot(session, "old-prunable");
        if (snap.kind !== "created") throw new Error("create failed");

        // Keep one newest snapshot so old one is pruned; remove old .sqlite first to prove unlink order
        const newerNow = now() + 1000;
        const fresh = createAuthority(store, {
          now: () => newerNow,
        }).createSnapshot(session, "newest");
        if (fresh.kind !== "created") throw new Error("fresh create failed");

        const dir = snapshotDirectory(dbPath);
        writeFileSync(
          join(dir, "retention.json"),
          JSON.stringify({ daily: 0, weekly: 0, pre_change_days: 0 }),
          { mode: 0o600 },
        );
        unlinkSync(snap.manifest.path);
        const manifestFile = join(dir, `${snap.manifest.id}.json`);
        expect(() =>
          pruneSnapshots(dbPath, false, newerNow + 10_000),
        ).toThrow();
        expect(existsSync(manifestFile)).toBe(true);
      });
    } finally {
      if (savedRoot !== undefined) process.env.TODO_ATTACHMENT_ROOT = savedRoot;
      scratch.remove();
    }
  });
});

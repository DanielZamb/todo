import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  type DeleteTaskCommand,
  type DependencyEdge,
  Instant,
  ProfileId,
  TaskId,
  TimeZoneId,
  Version,
} from "@todo/domain";
import { OpLogEntry } from "@todo/domain/history";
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
import type { ProfileFacts } from "../../sync/src/projection/derive.ts";
import { replayOperation } from "../../sync/src/replay/replay.ts";
import { applyTaskCommand } from "../src/append/append.ts";
import {
  type AppendObserver,
  appendObservations,
} from "../src/append/observations.ts";
import {
  batchTaskUpdateSql,
  deleteProfileTasksAsSet,
} from "../src/append/profile-deletion-batch.ts";
import { readProfileDeletionFacts } from "../src/append/profile-deletion-facts.ts";
import { recordProfileDeleted } from "../src/append/profile-deletion-log.ts";
import { credentialActor } from "../src/authority/actor.ts";
import { initializeOwnerAndProfile } from "../src/authority/initialize.ts";
import { resolveAuthority } from "../src/authority/resolve.ts";
import { readFeedBatch } from "../src/feed/batch.ts";
import { readFeedPosition } from "../src/feed/position.ts";
import { createAuthority, openStore, type Store } from "../src/index.ts";
import { projectDependency } from "../src/projection/dependencies.ts";
import { readVisibleTask } from "../src/projection/tasks.ts";
import { snapshotCacheForStore } from "../src/queries/profile-snapshot-cache.ts";
import { readProfileSnapshot } from "../src/queries/profile-snapshot-read.ts";
import { readManifest, snapshotDirectory } from "../src/snapshots/files.ts";
import { readPublicPosition } from "../src/sqlite/generation.ts";
import { createOwnerSnapshot } from "../src/sqlite/owner-snapshot.ts";
import { withSnapshotWriter, withWriter } from "../src/sqlite/store.ts";

type RecordedSpan = Parameters<AppendObserver>[0];

const decodeProfile = Schema.decodeUnknownSync(ProfileId);
const decodeTaskId = Schema.decodeUnknownSync(TaskId);
const decodeInstant = Schema.decodeUnknownSync(Instant);
const decodeVersion = Schema.decodeUnknownSync(Version);
const decodeTimeZoneId = Schema.decodeUnknownSync(TimeZoneId);
const decodeOpLogEntry = Schema.decodeUnknownSync(OpLogEntry);

const PASSPHRASE = "profile-deletion-set-test-passphrase";
const ALL_TABLES = [
  "op_log",
  "tasks",
  "task_dependencies",
  "task_history",
  "series",
  "projects",
  "tags",
  "credentials",
  "profiles",
  "purged_tasks",
  "sqlite_sequence",
] as const;

const sha256Hex = (text: string) =>
  createHash("sha256").update(text).digest("hex");

function useStore<A>(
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

type TableDump = {
  readonly count: number;
  readonly digest: string;
  readonly rowsJson: string;
};

function dumpAllTables(dbPath: string): Record<string, TableDump> {
  const db = new Database(dbPath, { readonly: true, strict: true });
  try {
    const out: Record<string, TableDump> = {};
    for (const table of ALL_TABLES) {
      const orderBy =
        table === "op_log"
          ? "ORDER BY seq"
          : table === "task_history"
            ? "ORDER BY profile, task_id, seq"
            : table === "task_dependencies"
              ? "ORDER BY profile_id, dependent_id, blocker_id"
              : table === "sqlite_sequence"
                ? "ORDER BY name"
                : "ORDER BY id";
      const rows = db.query(`SELECT * FROM ${table} ${orderBy}`).all();
      const rowsJson = JSON.stringify(rows);
      out[table] = {
        count: rows.length,
        digest: sha256Hex(rowsJson),
        rowsJson,
      };
    }
    return out;
  } finally {
    db.close(true);
  }
}

function listSnapshotFiles(dbPath: string): string[] {
  const dir = snapshotDirectory(dbPath);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).sort();
}

function emptyFacts(profile: {
  readonly id: ProfileId;
  readonly name: string;
  readonly created_at: Instant;
  readonly updated_at: Instant;
}): ProfileFacts {
  return {
    profile,
    tasks: [],
    projects: [],
    tags: [],
    dependencies: [],
    series: [],
  };
}

function replayHistoryFromOpLog(
  dbPath: string,
  profile: {
    readonly id: ProfileId;
    readonly name: string;
    readonly created_at: Instant;
    readonly updated_at: Instant;
  },
) {
  const db = new Database(dbPath, { readonly: true, strict: true });
  try {
    const rawRows = db
      .query(
        "SELECT seq, actor, profile, entity_version, event, from_version, to_version, outcome, reason FROM op_log ORDER BY seq",
      )
      .all() as Array<{
      readonly seq: number;
      readonly actor: string;
      readonly profile: string | null;
      readonly entity_version: number;
      readonly event: string;
      readonly from_version: number | null;
      readonly to_version: number | null;
      readonly outcome: string;
      readonly reason: string | null;
    }>;
    let facts = emptyFacts(profile);
    const states: unknown[] = [];
    for (const raw of rawRows) {
      const entry = decodeOpLogEntry({
        seq: raw.seq,
        actor: raw.actor,
        profile: raw.profile,
        entity_version: raw.entity_version,
        event: JSON.parse(raw.event) as unknown,
        from_version: raw.from_version,
        to_version: raw.to_version,
        outcome: raw.outcome,
        reason: raw.reason,
      });
      const step = replayOperation(facts, entry);
      if (step.kind === "applied") {
        facts = step.facts;
        states.push({ seq: step.seq, kind: step.kind, facts });
      } else {
        states.push({ seq: entry.seq, kind: step.kind });
      }
    }
    return states;
  } finally {
    db.close(true);
  }
}

async function runLegacySequentialDelete(
  store: Store,
  ownerCredential: string,
  targetProfile: ProfileId,
  now: () => number,
) {
  const spans = appendObservations(undefined);
  return withSnapshotWriter(store, ({ writer, copySnapshot }) => {
    const time = now();
    const auth = resolveAuthority(
      writer,
      { kind: "secret", secret: ownerCredential },
      { kind: "owner" },
      time,
    );
    if (auth.kind !== "allowed") {
      throw new Error(`Expected allowed auth, got ${auth.kind}`);
    }
    const actor = credentialActor(auth.credential);
    const decided = readProfileDeletionFacts(writer, targetProfile, true);
    if (decided.target === null) {
      throw new Error("Expected live Profile");
    }
    createOwnerSnapshot(
      store,
      `before Profile delete ${decided.target.name}`,
      now,
      copySnapshot,
    );
    const occurred_at = decodeInstant(new Date(now()).toISOString());
    const generation = (
      writer.all(
        "SELECT generation FROM store_state WHERE singleton = 1",
      )[0] as {
        readonly generation: number;
      }
    ).generation;
    for (const id of decided.taskIds) {
      const task = readVisibleTask(writer, targetProfile, id);
      if (task === null) throw new Error("Task disappeared");
      const applied = applyTaskCommand(writer, {
        actor,
        activeProfile: targetProfile,
        profile: targetProfile,
        generation,
        occurredAt: occurred_at,
        command: {
          kind: "DeleteTask",
          id,
          expectedVersion: task.version,
          with_dependencies: true,
        } satisfies DeleteTaskCommand,
        spans,
        includePosition: false,
      });
      if (applied.kind !== "applied") {
        throw new Error("Expected DeleteTask applied");
      }
    }
    const revoked = readProfileDeletionFacts(
      writer,
      targetProfile,
      true,
    ).tokenIds;
    const seq = recordProfileDeleted(
      writer,
      actor,
      occurred_at,
      decided.target,
      revoked,
    );
    const { changes } = writer.run(
      "UPDATE credentials SET revoked_at = ? WHERE profile = ? AND revoked_at IS NULL",
      occurred_at,
      targetProfile,
    );
    if (changes !== revoked.length) {
      throw new Error("Token revocation mismatch");
    }
    return {
      generated_at: occurred_at,
      profile: decided.target,
      dry_run: false as const,
      tasks_affected: decided.taskIds.length,
      sessions_revoked: 0 as const,
      access_tokens_revoked: revoked.length,
      operation_position: readPublicPosition(writer, seq),
    };
  });
}

describe("Profile deletion set optimization (P1 ec613ec6)", () => {
  it("matches sequential applyTaskCommand byte-for-byte across all 11 SQLite tables, Snapshot manifests, replayOperation, and readFeedBatch on 300 Tasks", {
    timeout: 30_000,
  }, async () => {
    const scratch = createScratchDirectory("ec613ec6-test-eq300-");
    try {
      const srcDir = join(scratch.path, "src");
      const setDir = join(scratch.path, "set");
      const refDir = join(scratch.path, "ref");
      mkdirSync(srcDir, { recursive: true, mode: 0o700 });
      mkdirSync(setDir, { recursive: true, mode: 0o700 });
      mkdirSync(refDir, { recursive: true, mode: 0o700 });

      const srcDbPath = join(srcDir, "todo.db");
      const setDbPath = join(setDir, "todo.db");
      const refDbPath = join(refDir, "todo.db");

      const keep = decodeProfile("keep");
      const target = decodeProfile("target");
      let seedClock = Date.parse("2026-11-24T10:00:00.000Z");
      const seedNow = () => seedClock;
      const seedInstant = () => {
        seedClock += 1000;
        return decodeInstant(new Date(seedClock).toISOString());
      };

      let ownerCred = "";
      let targetProfileRow!: {
        readonly id: ProfileId;
        readonly name: string;
        readonly created_at: Instant;
        readonly updated_at: Instant;
      };
      let preDeleteCutSeq = 0;

      await useStore(srcDbPath, async (store) => {
        await initializeOwnerAndProfile(
          store,
          { profile: keep, passphrase: PASSPHRASE },
          seedNow,
        );
        await initializeOwnerAndProfile(store, { profile: target }, seedNow);
        const authority = createAuthority(store, { now: seedNow });
        const session = await authority.signIn(PASSPHRASE);
        if (session.kind !== "issued") throw new Error("Sign in failed");
        ownerCred = session.issued.credential;

        // Scoped tokens: keep live, target already-revoked, target live
        const keepTok = authority.issueToken(ownerCred, {
          name: "keep-tok",
          profile: keep,
          scope: "read-write",
        });
        const oldTargetTok = authority.issueToken(ownerCred, {
          name: "target-revoked",
          profile: target,
          scope: "read-only",
        });
        const liveTargetTok = authority.issueToken(ownerCred, {
          name: "target-live",
          profile: target,
          scope: "read-write",
        });
        if (
          keepTok.kind !== "issued" ||
          oldTargetTok.kind !== "issued" ||
          liveTargetTok.kind !== "issued"
        ) {
          throw new Error("Expected tokens");
        }
        const revokeOld = authority.revokeToken(ownerCred, "target-revoked");
        if (revokeOld.kind !== "revoked") {
          throw new Error("Expected target-revoked revocation");
        }

        // Populate keep profile (must remain completely untouched)
        for (let i = 0; i < 12; i++) {
          const id = decodeTaskId(`keep-${String(i).padStart(4, "0")}`);
          const res = await authority.append({
            credential: ownerCred,
            profile: keep,
            generation: 1,
            occurredAt: seedInstant(),
            command: {
              kind: "CreateTask",
              id,
              title: `Keep ${i}`,
              project_name: "KeepProject",
              tag_names: ["keep-tag"],
              ...(i > 0
                ? {
                    depends_on: [
                      decodeTaskId(`keep-${String(i - 1).padStart(4, "0")}`),
                    ],
                  }
                : {}),
            },
          });
          if (res.kind !== "Committed") throw new Error("Keep create failed");
        }

        // Populate 300 visible Tasks + dependencies in target profile
        // Include A<-B<-C + A<-C, reverse edge (task-0010 -> task-0020), diamond (0030 -> 0031,0032 -> 0033),
        // project, tags, series, link attachment, external_id.
        const utc = decodeTimeZoneId("UTC");
        for (let i = 0; i < 300; i++) {
          const id = decodeTaskId(`t-${String(i).padStart(4, "0")}`);
          const occurredAt = seedInstant();
          const dependsOn: TaskId[] = [];
          if (i === 1) dependsOn.push(decodeTaskId("t-0000"));
          if (i === 2) {
            dependsOn.push(decodeTaskId("t-0000"), decodeTaskId("t-0001"));
          }
          if (i === 31 || i === 32) dependsOn.push(decodeTaskId("t-0030"));
          if (i === 33) {
            dependsOn.push(decodeTaskId("t-0031"), decodeTaskId("t-0032"));
          }
          if (i >= 40 && i < 290 && i % 2 === 0) {
            dependsOn.push(decodeTaskId(`t-${String(i - 1).padStart(4, "0")}`));
          }

          const baseCommand = {
            id,
            title: `Target Task ${i}`,
            ...(i % 5 === 0 ? { description: `Desc ${i}` } : {}),
            project_name: i % 3 === 0 ? "WorkProj" : "HomeProj",
            tag_names: i % 2 === 0 ? ["alpha", "beta"] : ["gamma"],
            ...(i % 4 === 0 ? { external_id: `ext-${i}` } : {}),
            ...(i % 10 === 0
              ? {
                  attachments: [
                    {
                      kind: "link" as const,
                      url: `https://example.test/item/${i}`,
                      name: `Link ${i}`,
                    },
                  ],
                }
              : {}),
            ...(dependsOn.length > 0 ? { depends_on: dependsOn } : {}),
          };

          const res = await authority.append({
            credential: ownerCred,
            profile: target,
            generation: 1,
            occurredAt,
            command:
              i === 5
                ? {
                    ...baseCommand,
                    kind: "CreateSeries",
                    recurrence: {
                      dtstart: {
                        kind: "instant" as const,
                        utc: occurredAt,
                        time_zone: utc,
                      },
                      rrule: "FREQ=DAILY",
                      exdate: [],
                    },
                  }
                : { ...baseCommand, kind: "CreateTask" },
          });
          if (res.kind !== "Committed") {
            throw new Error(`Create failed at ${i}: ${JSON.stringify(res)}`);
          }
        }

        // Add reverse edge: t-0010 depends on t-0020 (dependent < blocker)
        const revDep = await authority.append({
          credential: ownerCred,
          profile: target,
          generation: 1,
          occurredAt: seedInstant(),
          command: {
            kind: "AddDependency",
            dependent_id: decodeTaskId("t-0010"),
            blocker_id: decodeTaskId("t-0020"),
            expectedVersion: decodeVersion(1),
          },
        });
        if (revDep.kind !== "Committed") {
          throw new Error("Reverse dependency failed");
        }

        // Add 15 already-soft-deleted Tasks so pre-deleted rows remain untouched
        for (let i = 0; i < 15; i++) {
          const id = decodeTaskId(`z-predeleted-${String(i).padStart(2, "0")}`);
          const created = await authority.append({
            credential: ownerCred,
            profile: target,
            generation: 1,
            occurredAt: seedInstant(),
            command: { kind: "CreateTask", id, title: `Predeleted ${i}` },
          });
          if (created.kind !== "Committed")
            throw new Error("Pre create failed");
          const deleted = await authority.append({
            credential: ownerCred,
            profile: target,
            generation: 1,
            occurredAt: seedInstant(),
            command: {
              kind: "DeleteTask",
              id,
              expectedVersion: created.task.version,
              with_dependencies: true,
            },
          });
          if (deleted.kind !== "Committed")
            throw new Error("Pre delete failed");
        }

        targetProfileRow = store.readCut((reader) => {
          const profileFacts = readProfileDeletionFacts(reader, target, true);
          if (!profileFacts.target) throw new Error("Target missing");
          return profileFacts.target;
        }).value;
        preDeleteCutSeq = store.readCut(() => null).marker.seq;
      });

      // Clone closed/checkpointed SQLite database byte-for-byte
      copyFileSync(srcDbPath, setDbPath);
      copyFileSync(srcDbPath, refDbPath);

      const deleteTs = Date.parse("2026-11-24T12:34:56.000Z");
      const fixedNow = () => deleteTs;
      const expectedOccurredAt = decodeInstant(
        new Date(deleteTs).toISOString(),
      );

      const collectTerminalFeedPages = (
        store: Store,
        deletedSeq: number,
        startAfter: number,
      ) => {
        const feedPos = store.readCut((reader) =>
          readFeedPosition(reader),
        ).value;
        const pages: Array<ReturnType<typeof readFeedBatch>> = [];
        let cursor = startAfter;
        for (let guard = 0; guard < 10; guard++) {
          const batch = store.readCut((reader) =>
            readFeedBatch(
              reader,
              target,
              { kind: "deleted", seq: deletedSeq },
              feedPos,
              {
                after: cursor,
                publicGeneration: feedPos.through.generation,
              },
            ),
          ).value;
          pages.push(batch);
          if (batch.kind !== "scope_gone" || batch.legacy.kind === "end") {
            break;
          }
          cursor = batch.legacy.scannedThrough;
        }
        return pages;
      };

      let setReport!: Extract<
        Awaited<
          ReturnType<ReturnType<typeof createAuthority>["deleteProfile"]>
        >,
        { kind: "deleted" }
      >["report"];
      let feedPagesSet: Array<ReturnType<typeof readFeedBatch>> = [];

      await useStore(setDbPath, async (store) => {
        const authority = createAuthority(store, { now: fixedNow });
        const result = await authority.deleteProfile(
          { credential: ownerCred, profile: target },
          { with_tasks: true, dry_run: false },
        );
        expect(result.kind).toBe("deleted");
        if (result.kind !== "deleted") throw new Error("Expected deleted");
        setReport = result.report;
        feedPagesSet = collectTerminalFeedPages(
          store,
          result.report.operation_position.seq,
          preDeleteCutSeq,
        );
      });

      let refReport!: typeof setReport;
      let feedPagesRef: Array<ReturnType<typeof readFeedBatch>> = [];

      await useStore(refDbPath, async (store) => {
        refReport = await runLegacySequentialDelete(
          store,
          ownerCred,
          target,
          fixedNow,
        );
        feedPagesRef = collectTerminalFeedPages(
          store,
          refReport.operation_position.seq,
          preDeleteCutSeq,
        );
      });

      // 1. Report & counts
      expect(setReport).toEqual(refReport);
      expect(setReport.tasks_affected).toBe(300);
      expect(setReport.access_tokens_revoked).toBe(1);

      // 2. All 11 SQLite tables byte-for-byte identical
      const setDump = dumpAllTables(setDbPath);
      const refDump = dumpAllTables(refDbPath);
      const preDump = dumpAllTables(srcDbPath);
      for (const table of ALL_TABLES) {
        expect(setDump[table]?.count, `table ${table} count`).toBe(
          refDump[table]?.count,
        );
        expect(setDump[table]?.digest, `table ${table} digest`).toBe(
          refDump[table]?.digest,
        );
      }

      // Already soft-deleted Tasks, projects, tags, series, and keep rows untouched
      expect(setDump.projects?.digest).toBe(preDump.projects?.digest);
      expect(setDump.tags?.digest).toBe(preDump.tags?.digest);
      expect(setDump.series?.digest).toBe(preDump.series?.digest);

      // Single occurred_at across all new TaskDeleted + ProfileDeleted + credentials rows
      const setCheckDb = new Database(setDbPath, {
        readonly: true,
        strict: true,
      });
      try {
        const deletedEvents = setCheckDb
          .query(
            "SELECT event FROM op_log WHERE seq > ? AND outcome = 'committed' ORDER BY seq",
          )
          .all(preDeleteCutSeq) as Array<{ event: string }>;
        expect(deletedEvents).toHaveLength(301);
        const times = new Set(
          deletedEvents.map(
            ({ event }) =>
              (JSON.parse(event) as { occurred_at: string }).occurred_at,
          ),
        );
        expect([...times]).toEqual([expectedOccurredAt]);

        const keepCount = (
          setCheckDb
            .query("SELECT count(*) AS c FROM tasks WHERE profile_id = 'keep'")
            .get() as { c: number }
        ).c;
        expect(keepCount).toBe(12);

        const predelVersions = setCheckDb
          .query(
            "SELECT id, version FROM tasks WHERE profile_id = 'target' AND id LIKE 'z-predeleted-%' ORDER BY id",
          )
          .all();
        expect(predelVersions).toHaveLength(15);
        for (const row of predelVersions as Array<{ version: number }>) {
          expect(row.version).toBe(2);
        }
      } finally {
        setCheckDb.close(true);
      }

      // 3. Pre-delete Snapshot manifest facts & SQLite payload match identically
      const setSnaps = listSnapshotFiles(setDbPath).filter((f) =>
        f.endsWith(".json"),
      );
      const refSnaps = listSnapshotFiles(refDbPath).filter((f) =>
        f.endsWith(".json"),
      );
      expect(setSnaps).toHaveLength(1);
      expect(refSnaps).toHaveLength(1);
      const setSnapName = setSnaps[0]?.replace(/\.json$/, "");
      const refSnapName = refSnaps[0]?.replace(/\.json$/, "");
      if (!setSnapName || !refSnapName) {
        throw new Error("Expected Snapshot manifests");
      }
      const setManifest = readManifest(
        snapshotDirectory(setDbPath),
        setSnapName,
      ).value;
      const refManifest = readManifest(
        snapshotDirectory(refDbPath),
        refSnapName,
      ).value;
      expect({
        schema_version: setManifest.schema_version,
        seq: setManifest.seq,
        task_counts: setManifest.task_counts,
        sha256: setManifest.sha256,
      }).toEqual({
        schema_version: refManifest.schema_version,
        seq: refManifest.seq,
        task_counts: refManifest.task_counts,
        sha256: refManifest.sha256,
      });

      // 4. replayOperation parity across all ops from 0 -> ProfileDeleted -> scope_gone
      const setReplay = replayHistoryFromOpLog(setDbPath, targetProfileRow);
      const refReplay = replayHistoryFromOpLog(refDbPath, targetProfileRow);
      expect(setReplay).toEqual(refReplay);
      expect(setReplay.at(-1)).toEqual({
        seq: setReport.operation_position.seq,
        kind: "scope_gone",
      });

      // 5. readFeedBatch parity across all terminal pages + final end boundary
      expect(feedPagesSet).toEqual(feedPagesRef);
      expect(feedPagesSet.length).toBe(4);
      const terminalEntries = feedPagesSet.flatMap((page) =>
        page.kind === "scope_gone" && page.legacy.kind === "terminal"
          ? page.legacy.entries
          : [],
      );
      expect(terminalEntries).toHaveLength(301);
      expect(terminalEntries.at(-1)?.event.kind).toBe("ProfileDeleted");
      expect(feedPagesSet.at(-1)).toEqual({
        kind: "scope_gone",
        legacy: { kind: "end" },
      });
    } finally {
      scratch.remove();
    }
  });

  it("preserves dangling edges (deleted-to-deleted & live-to-deleted) and deletes > 130 live edges in chunks", {
    timeout: 30_000,
  }, async () => {
    const scratch = createScratchDirectory("ec613ec6-test-dangling-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      const keep = decodeProfile("keep");
      const target = decodeProfile("target");
      let clock = Date.parse("2026-11-24T11:00:00.000Z");
      const now = () => clock;
      const nextInstant = () => {
        clock += 1000;
        return decodeInstant(new Date(clock).toISOString());
      };

      const deletedToDeleted: DependencyEdge = {
        profile_id: target,
        dependent_id: decodeTaskId("del-2"),
        blocker_id: decodeTaskId("del-1"),
      };
      const liveToDeleted: DependencyEdge = {
        profile_id: target,
        dependent_id: decodeTaskId("live-anchor"),
        blocker_id: decodeTaskId("del-1"),
      };

      await useStore(dbPath, async (store) => {
        await initializeOwnerAndProfile(
          store,
          { profile: keep, passphrase: PASSPHRASE },
          now,
        );
        await initializeOwnerAndProfile(store, { profile: target }, now);
        const authority = createAuthority(store, { now });
        const session = await authority.signIn(PASSPHRASE);
        if (session.kind !== "issued") throw new Error("Expected session");
        const owner = session.issued.credential;

        // Create and soft-delete del-1 and del-2
        for (const id of [decodeTaskId("del-1"), decodeTaskId("del-2")]) {
          const c = await authority.append({
            credential: owner,
            profile: target,
            generation: 1,
            occurredAt: nextInstant(),
            command: { kind: "CreateTask", id, title: `Deleted ${id}` },
          });
          if (c.kind !== "Committed") throw new Error("Create failed");
          const d = await authority.append({
            credential: owner,
            profile: target,
            generation: 1,
            occurredAt: nextInstant(),
            command: {
              kind: "DeleteTask",
              id,
              expectedVersion: c.task.version,
              with_dependencies: true,
            },
          });
          if (d.kind !== "Committed") throw new Error("Delete failed");
        }

        // Anchor live task
        const anchor = await authority.append({
          credential: owner,
          profile: target,
          generation: 1,
          occurredAt: nextInstant(),
          command: {
            kind: "CreateTask",
            id: decodeTaskId("live-anchor"),
            title: "Live Anchor",
          },
        });
        if (anchor.kind !== "Committed") throw new Error("Anchor failed");

        // Inject the two dangling edges via projection writer
        withWriter(store, (writer) => {
          projectDependency(writer, "added", deletedToDeleted);
          projectDependency(writer, "added", liveToDeleted);
        });

        // Create 140 live chain tasks => 139 + 1 (to anchor) = 140 live edges (> EDGE_DELETE_BATCH_SIZE 130)
        for (let i = 0; i < 140; i++) {
          const id = decodeTaskId(`live-${String(i).padStart(3, "0")}`);
          const blocker =
            i === 0
              ? decodeTaskId("live-anchor")
              : decodeTaskId(`live-${String(i - 1).padStart(3, "0")}`);
          const created = await authority.append({
            credential: owner,
            profile: target,
            generation: 1,
            occurredAt: nextInstant(),
            command: {
              kind: "CreateTask",
              id,
              title: `Live ${i}`,
              depends_on: [blocker],
            },
          });
          if (created.kind !== "Committed") throw new Error("Live create fail");
        }

        const beforeSeq = store.readCut(() => null).marker.seq;
        const result = await authority.deleteProfile(
          { credential: owner, profile: target },
          { with_tasks: true, dry_run: false },
        );
        expect(result.kind).toBe("deleted");
        if (result.kind !== "deleted") throw new Error("Expected deleted");
        expect(result.report.tasks_affected).toBe(141);

        // Only the two dangling edges survive in task_dependencies
        const remaining = store.readCut((reader) =>
          reader.all(
            "SELECT profile_id, dependent_id, blocker_id FROM task_dependencies WHERE profile_id = ? ORDER BY dependent_id, blocker_id",
            target,
          ),
        ).value;
        expect(remaining).toEqual([deletedToDeleted, liveToDeleted]);

        // Dangling edges are omitted from TaskDeleted events; live edges are recorded
        const events = store.readCut((reader) =>
          reader
            .all(
              "SELECT event FROM op_log WHERE seq > ? AND json_extract(event, '$.kind') = 'TaskDeleted' ORDER BY seq",
              beforeSeq,
            )
            .map((r) => JSON.parse((r as { event: string }).event)),
        ).value as Array<{
          entity_version: number;
          dependencies?: { removed: DependencyEdge[] };
        }>;
        expect(events).toHaveLength(141);
        for (const ev of events) {
          for (const rem of ev.dependencies?.removed ?? []) {
            expect(rem).not.toEqual(deletedToDeleted);
            expect(rem).not.toEqual(liveToDeleted);
          }
        }
        const totalRemovedInEvents = events.reduce(
          (sum, ev) => sum + (ev.dependencies?.removed.length ?? 0),
          0,
        );
        expect(totalRemovedInEvents).toBe(140);
      });
    } finally {
      scratch.remove();
    }
  });

  it("pins batchTaskUpdateSql to VALUES outer scan + sqlite_autoindex_tasks_1 primary-key lookup via unary +tasks.profile_id", {
    timeout: 30_000,
  }, async () => {
    const scratch = createScratchDirectory("ec613ec6-test-eqp-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      await useStore(dbPath, async (store) => {
        await initializeOwnerAndProfile(store, {
          profile: "eqp",
          passphrase: PASSPHRASE,
        });
      });

      const db = new Database(dbPath, { readonly: true, strict: true });
      if ("function" in db && typeof db.function === "function") {
        db.function("domain_write_allowed", () => 0);
      }
      try {
        for (const n of [10, 250] as const) {
          const sql = batchTaskUpdateSql(n);
          const dummyParams: Array<string | number> = [];
          for (let i = 0; i < n; i++) {
            dummyParams.push(`t-${i}`, 1, "{}");
          }
          dummyParams.push("eqp");
          const plan = db
            .query(`EXPLAIN QUERY PLAN ${sql}`)
            .all(...dummyParams) as Array<{ detail: string }>;
          const details = plan.map((r) => r.detail);
          expect(
            details.some((d) =>
              new RegExp(`SCAN ${n}-ROW VALUES CLAUSE`).test(d),
            ),
          ).toBe(true);
          expect(
            details.some((d) =>
              d.includes(
                "SEARCH tasks USING INDEX sqlite_autoindex_tasks_1 (id=?)",
              ),
            ),
          ).toBe(true);
          expect(
            details.some((d) => /tasks_profile_id|tasks_id_profile/.test(d)),
          ).toBe(false);

          const unpinnedSql = sql.replace(
            "+tasks.profile_id = ?",
            "tasks.profile_id = ?",
          );
          const unpinnedPlan = db
            .query(`EXPLAIN QUERY PLAN ${unpinnedSql}`)
            .all(...dummyParams) as Array<{ detail: string }>;
          const unpinnedDetails = unpinnedPlan.map((r) => r.detail);
          expect(
            unpinnedDetails.some((d) =>
              /USING (?:COVERING )?INDEX tasks_(?:id_)?profile/.test(d),
            ),
          ).toBe(true);
        }
      } finally {
        db.close(true);
      }
    } finally {
      scratch.remove();
    }
  });

  it("rolls back all 11 tables and cleans Snapshot files on mid-chunk BEFORE UPDATE fault and m65_no_tombstone fault, then commits cleanly on retry", {
    timeout: 30_000,
  }, async () => {
    const scratch = createScratchDirectory("ec613ec6-test-fault-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      const keep = decodeProfile("keep");
      const target = decodeProfile("target");
      let clock = Date.parse("2026-11-24T13:00:00.000Z");
      const now = () => clock;
      const nextInstant = () => {
        clock += 1000;
        return decodeInstant(new Date(clock).toISOString());
      };
      let ownerCred = "";

      await useStore(dbPath, async (store) => {
        await initializeOwnerAndProfile(
          store,
          { profile: keep, passphrase: PASSPHRASE },
          now,
        );
        await initializeOwnerAndProfile(store, { profile: target }, now);
        const authority = createAuthority(store, { now });
        const session = await authority.signIn(PASSPHRASE);
        if (session.kind !== "issued") throw new Error("Expected session");
        ownerCred = session.issued.credential;
        authority.issueToken(ownerCred, {
          name: "fault-token",
          profile: target,
          scope: "read-only",
        });

        for (let i = 0; i < 280; i++) {
          const id = decodeTaskId(`f-${String(i).padStart(4, "0")}`);
          const res = await authority.append({
            credential: ownerCred,
            profile: target,
            generation: 1,
            occurredAt: nextInstant(),
            command: {
              kind: "CreateTask",
              id,
              title: `Fault Task ${i}`,
              ...(i > 0 && i % 5 === 0
                ? {
                    depends_on: [
                      decodeTaskId(`f-${String(i - 1).padStart(4, "0")}`),
                    ],
                  }
                : {}),
            },
          });
          if (res.kind !== "Committed") throw new Error("Create failed");
        }
      });

      const beforeDump = dumpAllTables(dbPath);
      expect(listSnapshotFiles(dbPath)).toEqual([]);

      // 1. Mid-chunk failure at task #260 (2nd chunk of 250 + 30)
      const trapDb = new Database(dbPath, { readwrite: true, strict: true });
      trapDb.exec(`
        CREATE TRIGGER mid_chunk_fault BEFORE UPDATE ON tasks
        WHEN NEW.id = 'f-0260'
        BEGIN SELECT RAISE(ABORT, 'mid-chunk update failure'); END;
      `);
      trapDb.close(true);

      await useStore(dbPath, async (store) => {
        const authority = createAuthority(store, { now });
        await expect(
          authority.deleteProfile(
            { credential: ownerCred, profile: target },
            { with_tasks: true, dry_run: false },
          ),
        ).rejects.toThrow("mid-chunk update failure");
      });

      expect(dumpAllTables(dbPath)).toEqual(beforeDump);
      expect(listSnapshotFiles(dbPath)).toEqual([]);

      // 2. m65_no_tombstone failure right after all Task batches finish
      const trapDb2 = new Database(dbPath, { readwrite: true, strict: true });
      trapDb2.exec("DROP TRIGGER mid_chunk_fault;");
      trapDb2.exec(`
        CREATE TRIGGER m65_no_tombstone BEFORE INSERT ON op_log
        WHEN json_extract(NEW.event, '$.kind') = 'ProfileDeleted'
        BEGIN SELECT RAISE(ABORT, 'injected failure'); END;
      `);
      trapDb2.close(true);

      await useStore(dbPath, async (store) => {
        const authority = createAuthority(store, { now });
        await expect(
          authority.deleteProfile(
            { credential: ownerCred, profile: target },
            { with_tasks: true, dry_run: false },
          ),
        ).rejects.toThrow("injected failure");
      });

      expect(dumpAllTables(dbPath)).toEqual(beforeDump);
      expect(listSnapshotFiles(dbPath)).toEqual([]);

      // 3. Drop trap and retry cleanly
      const cleanupDb = new Database(dbPath, { readwrite: true, strict: true });
      cleanupDb.exec("DROP TRIGGER m65_no_tombstone;");
      cleanupDb.close(true);

      await useStore(dbPath, async (store) => {
        const authority = createAuthority(store, { now });
        const retry = await authority.deleteProfile(
          { credential: ownerCred, profile: target },
          { with_tasks: true, dry_run: false },
        );
        expect(retry.kind).toBe("deleted");
        if (retry.kind === "deleted") {
          expect(retry.report.tasks_affected).toBe(280);
          expect(retry.report.access_tokens_revoked).toBe(1);
        }
      });

      expect(listSnapshotFiles(dbPath)).toHaveLength(2);
    } finally {
      scratch.remove();
    }
  });

  it("throws 'Task projection compare-and-swap failed' when tasks.version mismatches initial expected_version", {
    timeout: 30_000,
  }, async () => {
    const scratch = createScratchDirectory("ec613ec6-test-cas-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      const profile = decodeProfile("cas-profile");
      const clock = Date.parse("2026-11-24T14:00:00.000Z");
      const now = () => clock;
      const occurredAt = decodeInstant(new Date(clock).toISOString());

      await useStore(dbPath, async (store) => {
        await initializeOwnerAndProfile(
          store,
          { profile, passphrase: PASSPHRASE },
          now,
        );
        const authority = createAuthority(store, { now });
        const session = await authority.signIn(PASSPHRASE);
        if (session.kind !== "issued") throw new Error("Sign in failed");
        const owner = session.issued.credential;

        const c1 = await authority.append({
          credential: owner,
          profile,
          generation: 1,
          occurredAt,
          command: {
            kind: "CreateTask",
            id: decodeTaskId("cas-blocker"),
            title: "Blocker",
          },
        });
        const c2 = await authority.append({
          credential: owner,
          profile,
          generation: 1,
          occurredAt,
          command: {
            kind: "CreateTask",
            id: decodeTaskId("cas-dependent"),
            title: "Dependent",
            depends_on: [decodeTaskId("cas-blocker")],
          },
        });
        if (c1.kind !== "Committed" || c2.kind !== "Committed") {
          throw new Error("Create failed");
        }

        // Claim stale version 1 in visibleTasks while DB actually has version 2 for cas-dependent
        const edit = await authority.append({
          credential: owner,
          profile,
          generation: 1,
          occurredAt,
          command: {
            kind: "EditTask",
            id: decodeTaskId("cas-dependent"),
            expectedVersion: c2.task.version,
            changes: { title: "Bumped" },
          },
        });
        if (edit.kind !== "Committed") throw new Error("Edit failed");

        expect(() =>
          withWriter(store, (writer) => {
            deleteProfileTasksAsSet(writer, {
              actor: { id: "owner", kind: "owner" },
              profile,
              visibleTasks: [c1.task, c2.task], // c2.task still carries stale version 1
              occurredAt,
              spans: appendObservations(undefined),
            });
          }),
        ).toThrow("Task projection compare-and-swap failed");
      });
    } finally {
      scratch.remove();
    }
  });

  it("emits O(1) spans, supports dry_run preview, logs refusal rows, and clears ProfileSnapshotCache", {
    timeout: 30_000,
  }, async () => {
    const scratch = createScratchDirectory("ec613ec6-test-spans-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      const keep = decodeProfile("keep");
      const nonEmpty = decodeProfile("non-empty");
      const empty = decodeProfile("empty-prof");
      let clock = Date.parse("2026-11-24T15:00:00.000Z");
      const now = () => clock;
      const nextInstant = () => {
        clock += 1000;
        return decodeInstant(new Date(clock).toISOString());
      };

      await useStore(dbPath, async (store) => {
        await initializeOwnerAndProfile(
          store,
          { profile: keep, passphrase: PASSPHRASE },
          now,
        );
        await initializeOwnerAndProfile(store, { profile: nonEmpty }, now);
        await initializeOwnerAndProfile(store, { profile: empty }, now);
        const authority = createAuthority(store, { now });
        const session = await authority.signIn(PASSPHRASE);
        if (session.kind !== "issued") throw new Error("Sign in failed");
        const owner = session.issued.credential;
        authority.issueToken(owner, {
          name: "non-empty-tok",
          profile: nonEmpty,
          scope: "read-only",
        });

        for (let i = 0; i < 40; i++) {
          const id = decodeTaskId(`s-${String(i).padStart(3, "0")}`);
          const res = await authority.append({
            credential: owner,
            profile: nonEmpty,
            generation: 1,
            occurredAt: nextInstant(),
            command: {
              kind: "CreateTask",
              id,
              title: `Span Task ${i}`,
              ...(i > 0
                ? {
                    depends_on: [
                      decodeTaskId(`s-${String(i - 1).padStart(3, "0")}`),
                    ],
                  }
                : {}),
            },
          });
          if (res.kind !== "Committed") throw new Error("Create failed");
        }

        // Refusal: with_tasks: false on non-empty Profile
        const refuseNonEmpty = await authority.deleteProfile(
          { credential: owner, profile: nonEmpty },
          { with_tasks: false, dry_run: false },
        );
        expect(refuseNonEmpty.kind).toBe("refused");
        if (refuseNonEmpty.kind === "refused") {
          expect(refuseNonEmpty.code).toBe("profile_not_empty");
        }

        // Dry run: 0 writes, 0 snapshots, 1 domain span
        const drySeqBefore = store.readCut(() => null).marker.seq;
        const drySpans: RecordedSpan[] = [];
        const dry = await authority.deleteProfile(
          { credential: owner, profile: nonEmpty },
          { with_tasks: true, dry_run: true },
          (sample) => drySpans.push(sample),
        );
        expect(dry.kind).toBe("preview");
        if (dry.kind === "preview") {
          expect(dry.report.dry_run).toBe(true);
          expect(dry.report.tasks_affected).toBe(40);
          expect(dry.report.access_tokens_revoked).toBe(1);
        }
        expect(drySpans.map((s) => s.stage)).toEqual(["domain"]);
        expect(store.readCut(() => null).marker.seq).toBe(drySeqBefore);
        expect(listSnapshotFiles(dbPath)).toEqual([]);

        // Warm ProfileSnapshotCache for nonEmpty before deletion
        store.readCut((reader) => readProfileSnapshot(reader, nonEmpty));
        const cacheBefore = snapshotCacheForStore(store);
        expect(cacheBefore?.peek(nonEmpty)).toBeDefined();

        // Non-empty delete: exactly 3 spans (domain, graph with store.graph, projection)
        const nonEmptySpans: RecordedSpan[] = [];
        const deletedNonEmpty = await authority.deleteProfile(
          { credential: owner, profile: nonEmpty },
          { with_tasks: true, dry_run: false },
          (sample) => nonEmptySpans.push(sample),
        );
        expect(deletedNonEmpty.kind).toBe("deleted");
        expect(nonEmptySpans).toHaveLength(3);
        expect(nonEmptySpans.map((s) => s.stage).sort()).toEqual([
          "domain",
          "graph",
          "projection",
        ]);
        const graphSpan = nonEmptySpans.find((s) => s.stage === "graph");
        expect(
          graphSpan && "metadata" in graphSpan ? graphSpan.metadata : null,
        ).toEqual({
          operation: "tasks.write",
          statement: "store.graph",
        });

        // clearStoreSnapshotCache evicted cached ProfileSnapshot
        expect(cacheBefore?.peek(nonEmpty)).toBeUndefined();
        expect(cacheBefore?.stats().size).toBe(0);

        // Empty profile delete: exactly 2 spans (domain, projection — no graph span)
        const emptySpans: RecordedSpan[] = [];
        const deletedEmpty = await authority.deleteProfile(
          { credential: owner, profile: empty },
          { with_tasks: false, dry_run: false },
          (sample) => emptySpans.push(sample),
        );
        expect(deletedEmpty.kind).toBe("deleted");
        expect(emptySpans.map((s) => s.stage).sort()).toEqual([
          "domain",
          "projection",
        ]);

        // Last profile refusal + ProfileDeletionRejected recorded in op_log
        const refuseLast = await authority.deleteProfile(
          { credential: owner, profile: keep },
          { with_tasks: true, dry_run: false },
        );
        expect(refuseLast.kind).toBe("refused");
        if (refuseLast.kind === "refused") {
          expect(refuseLast.code).toBe("last_profile");
        }

        const rejectedKinds = store.readCut((reader) =>
          reader
            .all(
              "SELECT json_extract(event, '$.code') AS code FROM op_log WHERE outcome = 'rejected' AND json_extract(event, '$.kind') = 'ProfileDeletionRejected' ORDER BY seq",
            )
            .map((r) => (r as { code: string }).code),
        ).value;
        expect(rejectedKinds).toEqual(["profile_not_empty", "last_profile"]);
      });
    } finally {
      scratch.remove();
    }
  });
});

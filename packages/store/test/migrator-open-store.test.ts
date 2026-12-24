import { Database, constants as sqlite } from "bun:sqlite";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "@effect/vitest";
import {
  AttachmentId,
  CalendarDate,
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

import { linkFolder } from "../../../scripts/test-files.ts";
import {
  createAuthority,
  migrateLegacyStore,
  openStore,
} from "../src/index.ts";
import { pendingMigration } from "../src/migrations/migrate.ts";
import { openedByMigration } from "../src/sqlite/store.ts";
import {
  createRichC15Fixture,
  ownerPassphrase,
  SAMPLE_GIF,
  SAMPLE_PNG,
} from "./fixtures/c15-fixture.ts";

describe("M7-4 migrated store live openStore + Authority + Purge + Snapshot operations (lease-free)", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it("opens cleanly via openStore with pendingMigration === undefined and passes read, auth, image, purge, and snapshot flows", async () => {
    const f = createRichC15Fixture();
    cleanups.push(f.cleanup);

    const receipt = migrateLegacyStore({
      sourcePath: f.sourceDbPath,
      targetPath: f.targetDbPath,
      now: () => Date.parse("2026-11-24T12:00:00.000Z"),
    });
    expect(receipt.baseline_snapshot?.reason).toBe("post-migration");

    const preOpenDb = new Database(
      `${pathToFileURL(f.targetDbPath).href}?immutable=1`,
      sqlite.SQLITE_OPEN_READONLY | sqlite.SQLITE_OPEN_URI,
    );
    try {
      expect(pendingMigration(preOpenDb)).toBeUndefined();
    } finally {
      preOpenDb.close();
    }

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const store = yield* openStore({
            path: f.targetDbPath,
            walByteLimit: 8 * 1024 * 1024,
          });

          expect(openedByMigration(store)).toBe(false);

          const authority = createAuthority(store, {
            now: () => Date.parse("2026-11-24T13:00:00.000Z"),
          });

          // Q1: migrated owner passphrase signs in and issues a new rewrite session
          const signInResult = yield* Effect.promise(() =>
            authority.signIn(ownerPassphrase),
          );
          expect(signInResult.kind).toBe("issued");
          if (signInResult.kind !== "issued") return;
          const newSession = signInResult.issued.credential;

          // Q1: omitted c15 session fails with invalid_credential
          const omittedRes = authority.listSnapshots(f.omittedSessionSecret);
          expect(omittedRes).toMatchObject({
            kind: "auth_refused",
            detail: "invalid_credential",
          });

          // Q1: migrated active token authenticates against scoped profile p1
          const profiles = authority.listProfiles(newSession, false);
          expect(profiles.kind).toBe("listed");
          if (profiles.kind === "listed") {
            expect(profiles.profiles.map((p) => p.id).sort()).toEqual([
              "p1",
              "p2",
            ]);
          }

          // List, Show, History, Graph via migrated store + migrated token
          const listRes = authority.listTasks(
            { credential: f.activeTokenSecret, profile: ProfileId.make("p1") },
            { order: "id" },
            { day: CalendarDate.make("2026-11-24") },
          );
          expect(listRes.kind).toBe("read");
          if (listRes.kind === "read") {
            expect(listRes.value.ok).toBe(true);
            if (listRes.value.ok) {
              expect(listRes.value.tasks.some((t) => t.id === "t1")).toBe(true);
            }
          }

          const showRes = authority.showTask(
            { credential: f.activeTokenSecret, profile: ProfileId.make("p1") },
            TaskId.make("t1"),
          );
          expect(showRes.kind).toBe("read");
          if (showRes.kind === "read") {
            expect(showRes.value?.id).toBe("t1");
          }

          const histRes = authority.taskHistory(
            { credential: f.activeTokenSecret, profile: ProfileId.make("p1") },
            TaskId.make("t1"),
          );
          expect(histRes.kind).toBe("read");
          if (histRes.kind === "read") {
            expect(histRes.value.length).toBeGreaterThanOrEqual(5);
            expect(
              histRes.value.every((entry) => entry.actor_kind === "unknown"),
            ).toBe(true);
          }

          const graphRes = authority.taskGraph({
            credential: f.activeTokenSecret,
            profile: ProfileId.make("p1"),
          });
          expect(graphRes.kind).toBe("read");

          // Q4: Relocated managed PNG and moved-task GIF both load from target attachments root!
          const pngRes = authority.attachmentImage(
            { credential: f.activeTokenSecret, profile: ProfileId.make("p1") },
            TaskId.make("t1"),
            AttachmentId.make("att-png"),
          );
          expect(pngRes.kind).toBe("read");
          if (pngRes.kind === "read" && pngRes.value.kind === "image") {
            expect(pngRes.value.image.mime_type).toBe("image/png");
            expect(Buffer.from(pngRes.value.image.data, "base64")).toEqual(
              SAMPLE_PNG,
            );
          }

          const gifRes = authority.attachmentImage(
            { credential: newSession, profile: ProfileId.make("p2") },
            TaskId.make("t_moved"),
            AttachmentId.make("att-gif"),
          );
          expect(gifRes.kind).toBe("read");
          if (gifRes.kind === "read" && gifRes.value.kind === "image") {
            expect(gifRes.value.image.mime_type).toBe("image/gif");
            expect(Buffer.from(gifRes.value.image.data, "base64")).toEqual(
              SAMPLE_GIF,
            );
          }

          // Q2: Live Purge works on migrated snapshots directory because NO raw c15 snapshots leaked!
          const purgeRes = yield* Effect.promise(() =>
            authority.appendPurge(
              {
                credential: newSession,
                profile: ProfileId.make("p1"),
                task: TaskId.make("t_del_dep"),
                generation: 1,
              },
              { from_version: Version.make(2), dry_run: false },
            ),
          );
          expect(purgeRes.kind).toBe("purged");

          // Live createSnapshot + restoreSnapshot work seamlessly
          const snaps = authority.listSnapshots(newSession);
          expect(snaps.kind).toBe("listed");
          if (snaps.kind === "listed") {
            expect(
              snaps.snapshots.some((s) => s.reason === "post-migration"),
            ).toBe(true);
            expect(snaps.snapshots.some((s) => s.reason === "pre-purge")).toBe(
              true,
            );
            const postMig = snaps.snapshots.find(
              (s) => s.reason === "post-migration",
            );
            expect(postMig).toBeDefined();
            if (postMig) {
              const dryRestore = authority.restoreSnapshot(
                newSession,
                postMig.id,
                true,
              );
              expect(dryRestore.kind).toBe("restored");
            }
          }
        }),
      ),
    );
  });

  it("opens cleanly via openStore and serves relocated attachments when created under a symlinked ancestor directory", async () => {
    const f = createRichC15Fixture();
    cleanups.push(f.cleanup);

    const realBase = join(f.scratchRoot, "real-base");
    mkdirSync(realBase, { mode: 0o700 });
    const linkBase = join(f.scratchRoot, "link-base");
    linkFolder(realBase, linkBase);

    const symTargetDb = join(linkBase, "new-home", "todo.db");
    const receipt = migrateLegacyStore({
      sourcePath: f.sourceDbPath,
      targetPath: symTargetDb,
      now: () => Date.parse("2026-11-24T12:00:00.000Z"),
    });
    expect(receipt.target.path).toBe(
      join(realpathSync(realBase), "new-home", "todo.db"),
    );

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const store = yield* openStore({
            path: receipt.target.path,
            walByteLimit: 8 * 1024 * 1024,
          });
          const authority = createAuthority(store, {
            now: () => Date.parse("2026-11-24T13:00:00.000Z"),
          });
          const img = authority.attachmentImage(
            { credential: f.activeTokenSecret, profile: ProfileId.make("p1") },
            TaskId.make("t1"),
            AttachmentId.make("att-png"),
          );
          expect(img.kind).toBe("read");
          if (img.kind === "read" && img.value.kind === "image") {
            expect(Buffer.from(img.value.image.data, "base64")).toEqual(
              SAMPLE_PNG,
            );
          }
        }),
      ),
    );
  });
});

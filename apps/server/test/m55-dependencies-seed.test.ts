import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { ProfileId, TaskId } from "@todo/domain";
import type { SpanSample } from "@todo/profiler";
import {
  createAuthority,
  initializeOwnerAndProfile,
  openStore,
  runCredentialCleanup,
} from "@todo/store";
import { Effect } from "effect";
import { vi } from "vitest";

vi.mock("../../../packages/store/src/sqlite/engine.ts", () => ({
  engineSidecarName: "libtodo-sqlite3.dylib",
  loadPackagedEngine: () =>
    Object.freeze({
      version: "3.51.0",
      sourceId: "lease-free-bun-sqlite-mock",
    }),
}));

import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { linkFolder } from "../../../scripts/test-files.ts";
import { credentialCleanup } from "../src/credential-cleanup.ts";
import {
  M55_BASELINE_TIMESTAMP,
  M55_SEED_TASKS,
  M55SeedError,
  parseM55PassphraseStdin,
  parseM55SeedArgs,
  seedM55Dependencies,
} from "./fixtures/m55-dependencies-seed-lib.ts";

const passphrase = "m55-seed-test-passphrase-2026";

describe("P3 4768cbde m55-dependencies-seed helper", () => {
  it("seeds Owner, default & foreign Profiles, and 6 Tasks via authorized Append with zero secrets in receipt", async () => {
    const scratch = createScratchDirectory("m55-seed-unit-");
    try {
      const dbPath = join(scratch.path, ".todo", "todo.db");
      const receipt = await seedM55Dependencies({
        dbPath,
        home: scratch.path,
        passphrase,
      });

      const receiptJson = JSON.stringify(receipt);
      expect(receiptJson.includes(passphrase)).toBe(false);
      expect(receiptJson.includes("ses_")).toBe(false);
      expect(receipt).toMatchObject({
        fixture: "m55-dependencies",
        database: realpathSync(dbPath),
        timestamp: M55_BASELINE_TIMESTAMP,
        profiles: ["default", "foreign"],
        last_seq: 8,
        generation: "initial",
      });
      expect(receipt.tasks.map((task) => task.seq)).toEqual([3, 4, 5, 6, 7, 8]);

      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const store = yield* openStore({
              path: dbPath,
              walByteLimit: 4 * 1024 * 1024,
            });

            const opRows = store.readCut((reader) =>
              reader.all(
                `SELECT seq, profile, outcome,
                  json_extract(event, '$.kind') AS kind,
                  json_extract(event, '$.action') AS action,
                  json_extract(event, '$.task.id') AS task_id
                FROM op_log ORDER BY seq`,
              ),
            ).value;
            expect(opRows).toEqual([
              {
                seq: 1,
                profile: null,
                outcome: "committed",
                kind: "AuthChanged",
                action: "setupOwner",
                task_id: null,
              },
              {
                seq: 2,
                profile: null,
                outcome: "committed",
                kind: "AuthChanged",
                action: "signIn",
                task_id: null,
              },
              ...M55_SEED_TASKS.map((spec, index) => ({
                seq: index + 3,
                profile: spec.profile_id,
                outcome: "committed",
                kind: "TaskCreated",
                action: null,
                task_id: spec.id,
              })),
            ]);

            const authority = createAuthority(store);
            const signed = yield* Effect.promise(() =>
              authority.signIn(passphrase),
            );
            expect(signed.kind).toBe("issued");
            if (signed.kind !== "issued") return;
            const cred = signed.issued.credential;

            const profiles = authority.listProfiles(cred, false);
            expect(profiles.kind).toBe("listed");
            if (profiles.kind === "listed") {
              expect(profiles.profiles.map((profile) => profile.id)).toEqual([
                "default",
                "foreign",
              ]);
            }

            const absent = authority.showTask(
              { profile: ProfileId.make("elsewhere"), credential: cred },
              TaskId.make("30000000-0000-4000-8000-000000000003"),
            );
            expect(absent.kind).toBe("profile_absent");

            for (const spec of M55_SEED_TASKS) {
              const shown = authority.showTask(
                { profile: ProfileId.make(spec.profile_id), credential: cred },
                TaskId.make(spec.id),
              );
              expect(shown.kind).toBe("read");
              if (shown.kind !== "read" || shown.value === null) {
                throw new Error(`Expected seeded Task ${spec.id}`);
              }
              expect(shown.value).toMatchObject({
                id: spec.id,
                profile_id: spec.profile_id,
                title: spec.title,
                priority: spec.priority,
                energy: spec.energy,
                description: null,
                project_id: null,
                scheduled_at: null,
                due_at: null,
                estimate_min: null,
                source: "manual",
                tags: [],
                status: "open",
                occurrence: null,
                version: 1,
                created_at: M55_BASELINE_TIMESTAMP,
                updated_at: M55_BASELINE_TIMESTAMP,
                completed_at: null,
                deleted_at: null,
              });
            }

            for (const profileId of ["default", "foreign"] as const) {
              const graph = authority.taskGraph({
                profile: ProfileId.make(profileId),
                credential: cred,
              });
              expect(graph.kind).toBe("read");
              if (graph.kind === "read") {
                expect(graph.value.edges).toEqual([]);
              }
            }
          }),
        ),
      );
    } finally {
      scratch.remove();
    }
  });

  it("supports idempotent cold re-init without passphrase (0 extra op_log rows) while refusing duplicate Owner init", async () => {
    const scratch = createScratchDirectory("m55-seed-reinit-");
    try {
      const dbPath = join(scratch.path, ".todo", "todo.db");
      await seedM55Dependencies({ dbPath, home: scratch.path, passphrase });

      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const store = yield* openStore({
              path: dbPath,
              walByteLimit: 4 * 1024 * 1024,
            });
            const withoutPassphrase = yield* Effect.promise(() =>
              initializeOwnerAndProfile(store, { profile: "default" }),
            );
            expect(withoutPassphrase).toEqual({ kind: "initialized" });
            expect(store.readCut(() => null).marker).toEqual({
              generation: 1,
              seq: 8,
            });

            const withPassphrase = yield* Effect.promise(() =>
              initializeOwnerAndProfile(store, {
                profile: "default",
                passphrase,
              }),
            );
            expect(withPassphrase).toEqual({
              kind: "refused",
              code: "owner_exists",
            });
          }),
        ),
      );
    } finally {
      scratch.remove();
    }
  });

  it("supports explicit --timestamp overrides", async () => {
    const scratch = createScratchDirectory("m55-seed-ts-");
    try {
      const custom = "2026-11-24T08:09:10.000Z";
      const parsed = parseM55SeedArgs(
        ["--passphrase-stdin", "--timestamp", custom],
        {
          HOME: scratch.path,
          TODO_DB: join(scratch.path, "sub", "todo.db"),
        },
      );
      expect(parsed.timestamp).toBe(custom);
      const receipt = await seedM55Dependencies({
        dbPath: parsed.dbPath,
        home: parsed.home,
        timestamp: parsed.timestamp,
        passphrase,
      });
      expect(receipt.timestamp).toBe(custom);
    } finally {
      scratch.remove();
    }
  });

  it("enforces fail-closed CLI, path-containment, stdin, and existing-database guards", async () => {
    const scratch = createScratchDirectory("m55-seed-guards-");
    try {
      const validDb = join(scratch.path, ".todo", "todo.db");
      const expectSeedError = (fn: () => unknown, code: 1 | 2) => {
        try {
          fn();
          throw new Error("Expected M55SeedError");
        } catch (error) {
          expect(error).toBeInstanceOf(M55SeedError);
          if (error instanceof M55SeedError) expect(error.exitCode).toBe(code);
        }
      };

      expectSeedError(
        () => parseM55SeedArgs(["--db", validDb], { HOME: scratch.path }),
        2,
      );
      expectSeedError(
        () =>
          parseM55SeedArgs(
            ["--db", validDb, "--passphrase-stdin", "--passphrase", "secret"],
            { HOME: scratch.path },
          ),
        2,
      );
      expectSeedError(
        () =>
          parseM55SeedArgs(["--db", validDb, "--passphrase-stdin", "--bogus"], {
            HOME: scratch.path,
          }),
        2,
      );
      expectSeedError(
        () =>
          parseM55SeedArgs(
            ["--db", validDb, "--db", validDb, "--passphrase-stdin"],
            { HOME: scratch.path },
          ),
        2,
      );
      expectSeedError(
        () => parseM55SeedArgs(["--passphrase-stdin"], { HOME: scratch.path }),
        2,
      );
      expectSeedError(
        () =>
          parseM55SeedArgs(["--db", "relative.db", "--passphrase-stdin"], {
            HOME: scratch.path,
          }),
        2,
      );
      expectSeedError(
        () =>
          parseM55SeedArgs(["--db", validDb, "--passphrase-stdin"], {
            HOME: "relative-home",
          }),
        2,
      );
      expectSeedError(
        () =>
          parseM55SeedArgs(
            ["--db", "/tmp/outside-todo.db", "--passphrase-stdin"],
            { HOME: scratch.path },
          ),
        2,
      );
      expectSeedError(
        () =>
          parseM55SeedArgs(
            [
              "--db",
              validDb,
              "--passphrase-stdin",
              "--timestamp",
              "not-an-instant",
            ],
            { HOME: scratch.path },
          ),
        2,
      );
      expectSeedError(() => parseM55PassphraseStdin("\n"), 2);
      expectSeedError(() => parseM55PassphraseStdin("line1\nline2\n"), 2);

      // Symlink escape out of scratch HOME is refused with exitCode 2.
      const escapedTarget = createScratchDirectory("m55-seed-escape-");
      try {
        const symlinkDir = join(scratch.path, "link-dir");
        linkFolder(escapedTarget.path, symlinkDir);
        expectSeedError(
          () =>
            parseM55SeedArgs(
              ["--db", join(symlinkDir, "escaped.db"), "--passphrase-stdin"],
              { HOME: scratch.path },
            ),
          2,
        );
      } finally {
        escapedTarget.remove();
      }

      // Existing DB or sidecar refuses with exitCode 1.
      const seededDb = join(scratch.path, "existing.db");
      await seedM55Dependencies({
        dbPath: seededDb,
        home: scratch.path,
        passphrase,
      });
      await expect(
        seedM55Dependencies({
          dbPath: seededDb,
          home: scratch.path,
          passphrase,
        }),
      ).rejects.toMatchObject({ exitCode: 1 });

      for (const suffix of ["-wal", ".sock"]) {
        const target = join(scratch.path, `pre${suffix.replace(".", "-")}.db`);
        mkdirSync(scratch.path, { recursive: true });
        writeFileSync(`${target}${suffix}`, "leftover");
        await expect(
          seedM55Dependencies({
            dbPath: target,
            home: scratch.path,
            passphrase,
          }),
        ).rejects.toMatchObject({ exitCode: 1 });
      }
    } finally {
      scratch.remove();
    }
  });

  it("keeps seeded session unexpired at current wall-clock time so startup credentialCleanup deletes 0 rows and preserves seq 8", async () => {
    const scratch = createScratchDirectory("m55-seed-cleanup-");
    try {
      const dbPath = join(scratch.path, ".todo", "todo.db");
      await seedM55Dependencies({ dbPath, home: scratch.path, passphrase });

      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const store = yield* openStore({
              path: dbPath,
              walByteLimit: 4 * 1024 * 1024,
            });

            const pass = runCredentialCleanup(store, Date.now);
            expect(pass.deleted).toBe(0);
            expect(pass.nextExpiry).not.toBeNull();
            if (pass.nextExpiry !== null) {
              expect(pass.nextExpiry).toBeGreaterThan(Date.now());
            }

            const spans: SpanSample[] = [];
            const cleanup = credentialCleanup(store, (sample) => {
              spans.push(sample);
            });
            const waitMs = cleanup.tick();
            expect(spans).toEqual([]);
            expect(waitMs).not.toBeNull();
            if (waitMs !== null) {
              expect(waitMs).toBeGreaterThan(0);
            }

            expect(store.readCut(() => null).marker).toEqual({
              generation: 1,
              seq: 8,
            });

            const cleanupRows = store.readCut((reader) =>
              reader.all(
                `SELECT seq FROM op_log WHERE json_extract(event, '$.action') = 'cleanupExpired'`,
              ),
            ).value;
            expect(cleanupRows).toEqual([]);

            const taskTimestamps = store.readCut((reader) =>
              reader.all(
                `SELECT id,
                  json_extract(payload, '$.created_at') AS created_at,
                  json_extract(payload, '$.updated_at') AS updated_at
                FROM tasks ORDER BY id`,
              ),
            ).value;
            expect(taskTimestamps).toEqual(
              M55_SEED_TASKS.map((spec) => ({
                id: spec.id,
                created_at: M55_BASELINE_TIMESTAMP,
                updated_at: M55_BASELINE_TIMESTAMP,
              })),
            );
          }),
        ),
      );
    } finally {
      scratch.remove();
    }
  });
});
